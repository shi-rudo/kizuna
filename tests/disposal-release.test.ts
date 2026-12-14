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
 * An abort leaves the dependencies of a consumer whose cleanup still runs
 * without cleanup. A container that is kept after its disposal must not keep
 * these values alive.
 */
describe("a container after a disposeAsync() that an abort stopped", () => {
	it("keeps no reference to the values whose cleanup never started", async () => {
		const abandoned: WeakRef<object>[] = [];
		const tracked = (): object => {
			const value = {};
			abandoned.push(new WeakRef(value));
			return value;
		};
		let finishConsumer: () => void = () => undefined;
		const root = new ContainerBuilder()
			.registerSingletonFactory("pool", tracked)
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
		// Bun scans the stack conservatively, so a value can survive one run.
		for (
			let round = 0;
			round < 5 && abandoned.some((value) => value.deref() !== undefined);
			round++
		) {
			await nextTask();
			collectGarbage();
		}

		expect(abandoned.map((value) => value.deref() === undefined)).toEqual([
			true,
			true,
			true,
		]);
		// The test keeps both containers until here.
		expect(() => scope.get("connection")).toThrow(ContainerDisposedError);
		expect(() => root.get("pool")).toThrow(ContainerDisposedError);
		finishConsumer();
	});
});
