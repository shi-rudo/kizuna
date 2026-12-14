import { afterEach, describe, expect, it } from "vitest";
import {
	ContainerBuilder,
	ContainerDisposedError,
	ServiceResolutionError,
} from "../src";

let stopRecording: (() => unknown[]) | undefined;

/**
 * Records unhandled rejections in place of the other listeners until the
 * returned function restores them. A test can then expect a rejection that
 * a caller ignored.
 */
const recordUnhandledRejections = (): (() => unknown[]) => {
	const others = process.listeners("unhandledRejection");
	const reasons: unknown[] = [];
	const record = (reason: unknown): void => {
		reasons.push(reason);
	};
	process.removeAllListeners("unhandledRejection");
	process.on("unhandledRejection", record);
	stopRecording = () => {
		stopRecording = undefined;
		process.off("unhandledRejection", record);
		for (const listener of others) {
			process.on("unhandledRejection", listener);
		}
		return reasons;
	};
	return stopRecording;
};

afterEach(() => {
	stopRecording?.();
});

const nextTask = (): Promise<void> =>
	new Promise((resolve) => setTimeout(resolve, 5));

describe("the rejection of an alias Promise", () => {
	it("stays visible when the caller ignores the delivered alias", async () => {
		const stop = recordUnhandledRejections();
		const pending = Promise.withResolvers<never>();
		const failure = new Error("pool unavailable");
		const root = new ContainerBuilder()
			.registerSingletonFactory("pool", () => pending.promise)
			.registerSingletonFactory("db", ["pool"], (pool) => pool)
			.build();

		void root.get("db");
		pending.reject(failure);
		await nextTask();

		expect(stop()).toEqual([failure]);
		await root.disposeAsync();
	});

	it("is not reported when a later member fails the getAll() that created it", async () => {
		const stop = recordUnhandledRejections();
		const pending = Promise.withResolvers<never>();
		const root = new ContainerBuilder()
			.registerSingletonFactory("pool", () => pending.promise)
			.addSingletonFactory("batch", ["pool"], (pool) => pool)
			.addTransientFactory("batch", () => {
				throw new Error("member failed");
			})
			.build();

		expect(() => root.startScope().getAll("batch")).toThrow(
			ServiceResolutionError,
		);
		pending.reject(new Error("pool unavailable"));
		await nextTask();

		expect(stop()).toEqual([]);
		await root.disposeAsync().catch(() => undefined);
	});

	describe.each([
		"dispose",
		"disposeAsync",
	] as const)("of a scoped service whose factory starts %s()", (method) => {
		it("is not reported when the resolution fails", async () => {
			const stop = recordUnhandledRejections();
			const pending = Promise.withResolvers<never>();
			let shutdown: unknown;
			const root = new ContainerBuilder()
				.registerSingletonFactory("pool", () => pending.promise)
				.registerSingletonFactory("db", ["pool"], (pool) => pool)
				.registerScopedFactory("client", (current) => {
					const db = current.get("db");
					shutdown = current[method]();
					return db;
				})
				.build();
			const scope = root.startScope();

			expect(() => scope.get("client")).toThrow(ContainerDisposedError);
			await shutdown;
			pending.reject(new Error("pool unavailable"));
			await nextTask();

			expect(stop()).toEqual([]);
			await root.disposeAsync().catch(() => undefined);
		});
	});

	it("is not reported when a diagnostics listener disposes the scope after the creation", async () => {
		const stop = recordUnhandledRejections();
		const pending = Promise.withResolvers<never>();
		let scope: { dispose(): void } | undefined;
		const root = new ContainerBuilder()
			.registerSingletonFactory("pool", () => pending.promise)
			.registerSingletonFactory("db", ["pool"], (pool) => pool)
			.registerScopedFactory("client", (current) => current.get("db"))
			.build({
				diagnostics: {
					level: "debug",
					listener(event) {
						if (
							event.code === "SERVICE_CREATED" &&
							event.serviceKey === "client"
						) {
							scope?.dispose();
						}
					},
				},
			});
		const requestScope = root.startScope();
		scope = requestScope;

		expect(() => requestScope.get("client")).toThrow(ContainerDisposedError);
		pending.reject(new Error("pool unavailable"));
		await nextTask();

		expect(stop()).toEqual([]);
		await root.disposeAsync().catch(() => undefined);
	});
});
