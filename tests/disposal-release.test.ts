import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { ContainerBuilder, ContainerDisposedError } from "../src";

declare const Bun: { gc(force: boolean): void } | undefined;

/**
 * Returns the gc() function of the runtime. On Node.js without --expose-gc,
 * a new context created after the flag is set has it. Bun ignores the flag
 * and has its own function.
 */
const garbageCollector = (): (() => void) => {
	const exposed = (globalThis as { gc?: () => void }).gc;
	if (typeof exposed === "function") {
		return exposed;
	}
	if (typeof Bun !== "undefined") {
		return () => Bun?.gc(true);
	}
	setFlagsFromString("--expose-gc");
	return runInNewContext("gc") as () => void;
};
const collectGarbage = garbageCollector();

const nextTask = (): Promise<void> =>
	new Promise((resolve) => setTimeout(resolve, 0));

/**
 * An abort leaves the dependencies of a consumer whose cleanup still runs for
 * later: they are cleaned up once that consumer finishes. A container that is
 * kept after its disposal must not keep them alive beyond that.
 */
describe("a container after a disposeAsync() that an abort stopped", () => {
	it("keeps no reference to a value below a consumer once its late cleanup ran", async () => {
		let pool: WeakRef<object> | undefined;
		const tracked = (): object => ({});
		let finishConsumer: () => void = () => undefined;
		const root = new ContainerBuilder()
			.registerSingletonFactory("pool", () => {
				const value = {};
				pool = new WeakRef(value);
				return value;
			})
			.registerSingletonFactory("outbox", (current) => {
				current.get("pool");
				return {
					[Symbol.asyncDispose]: () =>
						new Promise<void>((resolve) => {
							finishConsumer = resolve;
						}),
				};
			})
			.registerScopedFactory("connection", tracked)
			.addScopedFactory("handlers", tracked)
			.addScopedFactory("handlers", () => ({}))
			.registerScopedFactory("request", (current) => {
				current.get("connection");
				current.getAll("handlers");
				return {
					[Symbol.asyncDispose]: () => new Promise<void>(() => {}),
				};
			})
			.build();
		const scope = root.startScope();
		root.get("outbox");
		scope.get("request");
		const controller = new AbortController();

		const disposals = [scope, root].map((container) =>
			container
				.disposeAsync({ signal: controller.signal })
				.catch((error: unknown) => error),
		);
		await nextTask();
		controller.abort(new Error("shutdown limit reached"));
		await Promise.all(disposals);
		await nextTask();
		collectGarbage();

		// The outbox cleanup can still finish, so the pool waits for it. The
		// values below the request cleanup, which never finishes, wait as long
		// as that cleanup exists; whether a runtime collects such a pending
		// cleanup is up to the runtime.
		expect(pool?.deref()).toBeDefined();

		finishConsumer();
		// Bun scans the stack conservatively, so a value can survive one run.
		for (let round = 0; round < 5 && pool?.deref() !== undefined; round++) {
			await nextTask();
			collectGarbage();
		}

		expect(pool?.deref()).toBeUndefined();
		// The test keeps both containers until here.
		expect(() => scope.get("connection")).toThrow(ContainerDisposedError);
		expect(() => root.get("pool")).toThrow(ContainerDisposedError);
	});

	it("keeps no reference to a scoped value below a consumer once its late cleanup ran", async () => {
		let connection: WeakRef<object> | undefined;
		let finishConsumer: () => void = () => undefined;
		const container = new ContainerBuilder()
			.registerScopedFactory("connection", () => {
				const value = {};
				connection = new WeakRef(value);
				return value;
			})
			.registerScopedFactory("consumer", (current) => {
				current.get("connection");
				return {
					[Symbol.asyncDispose]: () =>
						new Promise<void>((resolve) => {
							finishConsumer = resolve;
						}),
				};
			})
			.build();
		const scope = container.startScope();
		scope.get("consumer");
		const controller = new AbortController();
		const disposal = scope
			.disposeAsync({ signal: controller.signal })
			.catch((error: unknown) => error);
		await nextTask();
		controller.abort(new Error("request deadline"));
		await disposal;

		finishConsumer();
		// Bun scans the stack conservatively, so a value can survive one run.
		for (
			let round = 0;
			round < 5 && connection?.deref() !== undefined;
			round++
		) {
			await nextTask();
			collectGarbage();
		}

		expect(connection?.deref()).toBeUndefined();
		// The test keeps the scope until here.
		expect(() => scope.get("connection")).toThrow(ContainerDisposedError);
	});

	// Bun keeps an async function that waits for a Promise that nothing can
	// settle, so only Node.js can show that the scope itself holds nothing.
	it.runIf(!process.versions.bun)(
		"keeps no reference in a disposed scope to a value below a consumer that never finishes",
		async () => {
			let connection: WeakRef<object> | undefined;
			let handler: WeakRef<object> | undefined;
			const container = new ContainerBuilder()
				.registerScopedFactory("connection", () => {
					const value = {};
					connection = new WeakRef(value);
					return value;
				})
				.addScopedFactory("handlers", () => {
					const value = {};
					handler = new WeakRef(value);
					return value;
				})
				.addScopedFactory("handlers", () => ({}))
				.registerScopedFactory("consumer", (current) => {
					current.get("connection");
					current.getAll("handlers");
					return {
						[Symbol.asyncDispose]: () => new Promise<void>(() => {}),
					};
				})
				.build();
			const scope = container.startScope();
			scope.get("consumer");
			const controller = new AbortController();
			const disposal = scope
				.disposeAsync({ signal: controller.signal })
				.catch((error: unknown) => error);
			await nextTask();
			controller.abort(new Error("request deadline"));
			await disposal;

			const alive = () =>
				connection?.deref() !== undefined || handler?.deref() !== undefined;
			for (let round = 0; round < 5 && alive(); round++) {
				await nextTask();
				collectGarbage();
			}

			expect([connection?.deref(), handler?.deref()]).toEqual([
				undefined,
				undefined,
			]);
			// The test keeps the scope until here.
			expect(() => scope.get("connection")).toThrow(ContainerDisposedError);
		},
	);
});
