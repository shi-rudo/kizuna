import { getEventListeners } from "node:events";
import { describe, expect, it, vi } from "vitest";
import {
	ContainerBuilder,
	type DiagnosticEvent,
	DisposalError,
	type DisposalSignal,
} from "../src";

const rejection = (promise: Promise<unknown>): Promise<unknown> =>
	promise.then(
		() => undefined,
		(error: unknown) => error,
	);

const flushMicrotasks = async (): Promise<void> => {
	for (let round = 0; round < 20; round++) {
		await Promise.resolve();
	}
};

/** A cleanup hook that waits until the test settles it. */
const gatedCleanup = (name: string, events: string[]) => {
	let settle: { finish(): void; fail(error: Error): void } = {
		finish: () => undefined,
		fail: () => undefined,
	};
	return {
		settle: () => settle,
		value: {
			async [Symbol.asyncDispose](): Promise<void> {
				events.push(`${name}:start`);
				await new Promise<void>((finish, fail) => {
					settle = { finish, fail };
				});
				events.push(`${name}:end`);
			},
		},
	};
};

describe("disposeAsync() with an abort signal", () => {
	it("stops waiting for a factory Promise that never settles", async () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("db", () => new Promise<never>(() => {}))
			.build();
		void container.get("db");
		const controller = new AbortController();
		const reason = new Error("shutdown limit reached");

		const disposal = rejection(
			container.disposeAsync({ signal: controller.signal }),
		);
		controller.abort(reason);
		const error = await disposal;

		expect(error).toBeInstanceOf(DisposalError);
		expect((error as DisposalError).failures).toEqual([
			expect.objectContaining({ serviceKey: "db", error: reason }),
		]);
	});

	it("starts no cleanup of a dependency whose consumer it stopped waiting for", async () => {
		const events: string[] = [];
		const hanging = gatedCleanup("consumer", events);
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => ({
				async [Symbol.asyncDispose](): Promise<void> {
					events.push("pool");
				},
			}))
			.registerSingletonFactory("consumer", ["pool"], () => hanging.value)
			.build();
		container.get("consumer");
		const controller = new AbortController();

		const disposal = rejection(
			container.disposeAsync({ signal: controller.signal }),
		);
		await flushMicrotasks();
		controller.abort(new Error("shutdown limit reached"));
		const error = await disposal;

		// The consumer may still write into the pool, so the pool stays open.
		expect(events).toEqual(["consumer:start"]);
		expect((error as DisposalError).failures.map((f) => f.serviceKey)).toEqual([
			"pool",
			"consumer",
		]);
	});

	it("reports no failure for an alias below a consumer it stopped waiting for", async () => {
		const events: string[] = [];
		const hanging = gatedCleanup("consumer", events);
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => ({
				dispose(): void {
					events.push("pool");
				},
			}))
			.registerSingletonFactory("alias", ["pool"], (pool) => pool)
			.registerSingletonFactory("consumer", ["alias"], () => hanging.value)
			.build();
		container.get("consumer");
		const controller = new AbortController();

		const disposal = rejection(
			container.disposeAsync({ signal: controller.signal }),
		);
		await flushMicrotasks();
		controller.abort(new Error("shutdown limit reached"));
		const error = await disposal;

		// The alias owns no cleanup, so the disposal skipped no work of its own.
		expect(events).toEqual(["consumer:start"]);
		expect((error as DisposalError).failures.map((f) => f.serviceKey)).toEqual([
			"pool",
			"consumer",
		]);
	});

	it("still cleans up a dependency whose consumer settled after the abort", async () => {
		const events: string[] = [];
		const hanging = gatedCleanup("hanging", events);
		const container = new ContainerBuilder()
			.registerSingletonFactory("hanging", () => hanging.value)
			.registerSingletonFactory("pool", () => ({
				async [Symbol.asyncDispose](): Promise<void> {
					events.push("pool");
				},
			}))
			.registerSingletonFactory("consumer", ["pool"], () => ({
				async [Symbol.asyncDispose](): Promise<void> {
					events.push("consumer");
				},
			}))
			.build();
		container.get("hanging");
		container.get("consumer");

		const error = await rejection(
			container.disposeAsync({ signal: AbortSignal.abort(new Error("late")) }),
		);

		expect(events).toEqual(["hanging:start", "consumer", "pool"]);
		expect((error as DisposalError).failures.map((f) => f.serviceKey)).toEqual([
			"hanging",
		]);
	});

	it("reports a cleanup that fails after the abort as UNAWAITED_CLEANUP_FAILED", async () => {
		const events: string[] = [];
		const diagnostics: DiagnosticEvent[] = [];
		const late = gatedCleanup("late", events);
		const container = new ContainerBuilder()
			.registerSingletonFactory("late", () => late.value)
			.build({ diagnostics: { listener: (event) => diagnostics.push(event) } });
		container.get("late");
		const controller = new AbortController();
		const disposal = rejection(
			container.disposeAsync({ signal: controller.signal }),
		);
		await flushMicrotasks();
		controller.abort(new Error("shutdown limit reached"));
		await disposal;
		const failure = new Error("close failed late");

		late.settle().fail(failure);
		await flushMicrotasks();

		expect(diagnostics).toEqual([
			expect.objectContaining({
				code: "UNAWAITED_CLEANUP_FAILED",
				serviceKey: "late",
				operation: "disposeAsync",
				error: failure,
			}),
		]);
	});

	it("does not wait for any cleanup when the signal is aborted already", async () => {
		const events: string[] = [];
		const hanging = gatedCleanup("service", events);
		const container = new ContainerBuilder()
			.registerSingletonFactory("service", () => hanging.value)
			.build();
		container.get("service");
		const reason = new Error("no time left");

		const error = await rejection(
			container.disposeAsync({ signal: AbortSignal.abort(reason) }),
		);

		expect(events).toEqual(["service:start"]);
		expect((error as DisposalError).failures).toEqual([
			expect.objectContaining({ serviceKey: "service", error: reason }),
		]);
	});

	it("resolves as before when the signal does not abort", async () => {
		const events: string[] = [];
		const container = new ContainerBuilder()
			.registerSingletonFactory("service", () => ({
				async [Symbol.asyncDispose](): Promise<void> {
					events.push("service");
				},
			}))
			.build();
		container.get("service");

		await container.disposeAsync({ signal: new AbortController().signal });

		expect(events).toEqual(["service"]);
	});

	it("stops waiting in a scope", async () => {
		const container = new ContainerBuilder()
			.registerScopedFactory("session", () => new Promise<never>(() => {}))
			.build();
		const scope = container.startScope();
		void scope.get("session");
		const controller = new AbortController();

		const disposal = rejection(
			scope.disposeAsync({ signal: controller.signal }),
		);
		controller.abort(new Error("request ended"));
		const error = await disposal;

		expect((error as DisposalError).failures).toEqual([
			expect.objectContaining({ serviceKey: "session" }),
		]);
	});

	it("lists no service that has nothing left to clean up", async () => {
		const events: string[] = [];
		const hanging = gatedCleanup("hanging", events);
		const container = new ContainerBuilder()
			.registerSingletonFactory("unused", () => ({}))
			.registerSingletonFactory("quick", () => ({
				async [Symbol.asyncDispose](): Promise<void> {},
			}))
			.registerSingletonFactory("hanging", () => hanging.value)
			.build();
		container.get("quick");
		container.get("hanging");

		const error = await rejection(
			container.disposeAsync({ signal: AbortSignal.abort(new Error("late")) }),
		);

		expect((error as DisposalError).failures.map((f) => f.serviceKey)).toEqual([
			"hanging",
		]);
	});

	it("adds one abort listener for the whole disposal and removes it", async () => {
		const builder = new ContainerBuilder();
		for (let index = 0; index < 12; index++) {
			builder.addSingletonFactory("services", () => ({
				async [Symbol.asyncDispose](): Promise<void> {},
			}));
		}
		const container = builder.build();
		container.getAll("services");
		const controller = new AbortController();
		const added = vi.spyOn(controller.signal, "addEventListener");
		const removed = vi.spyOn(controller.signal, "removeEventListener");

		await container.disposeAsync({ signal: controller.signal });

		expect(added).toHaveBeenCalledTimes(1);
		expect(removed).toHaveBeenCalledTimes(1);
	});

	it("keeps maxAsyncDisposalConcurrency and starts a waiting cleanup later, when a slot frees", async () => {
		const events: string[] = [];
		const hanging = gatedCleanup("hanging", events);
		const container = new ContainerBuilder()
			.registerSingletonFactory("hanging", () => hanging.value)
			.registerSingletonFactory("other", () => ({
				async [Symbol.asyncDispose](): Promise<void> {
					events.push("other");
				},
			}))
			.build({ maxAsyncDisposalConcurrency: 1 });
		container.get("hanging");
		container.get("other");
		const controller = new AbortController();

		const disposal = rejection(
			container.disposeAsync({ signal: controller.signal }),
		);
		await flushMicrotasks();
		controller.abort(new Error("shutdown limit reached"));
		const error = await disposal;
		hanging.settle().finish();
		await new Promise((resolve) => setTimeout(resolve, 0));

		// "other" waited for a slot when the signal aborted. It is a failure of
		// the disposal, and it starts in the background once the slot frees.
		expect(events).toEqual(["hanging:start", "hanging:end", "other"]);
		expect((error as DisposalError).failures.map((f) => f.serviceKey)).toEqual([
			"hanging",
			"other",
		]);
	});

	it("starts a consumer that waited for a slot before its dependency, also after the abort", async () => {
		const events: string[] = [];
		const controller = new AbortController();
		const resource = (name: string) => ({
			async [Symbol.asyncDispose](): Promise<void> {
				events.push(name);
			},
		});
		const container = new ContainerBuilder()
			// Holds the only slot, and finishes one timer turn after the abort:
			// after the consumer gave up its wait, before the dependency gives up.
			.registerSingletonFactory("holder", () => ({
				async [Symbol.asyncDispose](): Promise<void> {
					events.push("holder:start");
					await new Promise((resolve) =>
						controller.signal.addEventListener("abort", resolve, {
							once: true,
						}),
					);
					await new Promise((resolve) => setTimeout(resolve, 0));
					events.push("holder:end");
				},
			}))
			.registerSingletonFactory("dependency", () => resource("dependency"))
			.registerSingletonFactory("consumer", ["dependency"], () =>
				resource("consumer"),
			)
			.build({ maxAsyncDisposalConcurrency: 1 });
		container.get("holder");
		container.get("consumer");

		const disposal = rejection(
			container.disposeAsync({ signal: controller.signal }),
		);
		await flushMicrotasks();
		controller.abort(new Error("shutdown limit reached"));
		const error = await disposal;
		await new Promise((resolve) => setTimeout(resolve, 0));

		// The consumer waited for the slot at the abort, so it starts once the
		// holder frees the slot, and the dependency waits for it.
		expect(events).toEqual([
			"holder:start",
			"holder:end",
			"consumer",
			"dependency",
		]);
		expect((error as DisposalError).failures.map((f) => f.serviceKey)).toEqual([
			"holder",
			"dependency",
			"consumer",
		]);
	});

	it("reports a cleanup that fails before the abort only in the DisposalError", async () => {
		const diagnostics: DiagnosticEvent[] = [];
		const failure = new Error("close failed");
		const container = new ContainerBuilder()
			.registerSingletonFactory("failing", () => ({
				async [Symbol.asyncDispose](): Promise<void> {
					throw failure;
				},
			}))
			.build({ diagnostics: { listener: (event) => diagnostics.push(event) } });
		container.get("failing");
		const controller = new AbortController();

		const disposal = rejection(
			container.disposeAsync({ signal: controller.signal }),
		);
		void Promise.resolve().then(() => controller.abort());
		const error = await disposal;
		await flushMicrotasks();

		expect((error as DisposalError).failures).toEqual([
			expect.objectContaining({ serviceKey: "failing", error: failure }),
		]);
		expect(diagnostics).toEqual([]);
	});

	it("stops the wait of a later call that passes a signal", async () => {
		const events: string[] = [];
		const hanging = gatedCleanup("hanging", events);
		const container = new ContainerBuilder()
			.registerSingletonFactory("hanging", () => hanging.value)
			.build();
		container.get("hanging");
		void rejection(container.disposeAsync());
		const reason = new Error("shutdown limit reached");

		const error = await rejection(
			container.disposeAsync({ signal: AbortSignal.abort(reason) }),
		);

		expect(error).toBe(reason);
	});

	it("removes its abort listener from the signal of a later call once the cleanup finishes", async () => {
		const events: string[] = [];
		const hanging = gatedCleanup("hanging", events);
		const container = new ContainerBuilder()
			.registerSingletonFactory("hanging", () => hanging.value)
			.build();
		container.get("hanging");
		const listeners = new Set<() => void>();
		const signal = {
			aborted: false,
			addEventListener(_type: "abort", listener: () => void): void {
				listeners.add(listener);
			},
			removeEventListener(_type: "abort", listener: () => void): void {
				listeners.delete(listener);
			},
		};
		const first = container.disposeAsync();
		const later = container.disposeAsync({ signal });
		await flushMicrotasks();
		const listenersWhileWaiting = listeners.size;

		hanging.settle().finish();
		await Promise.all([first, later]);

		expect([listenersWhileWaiting, listeners.size]).toEqual([1, 0]);
	});

	it("lists no service with nothing to clean up under a concurrency limit", async () => {
		const events: string[] = [];
		const hanging = gatedCleanup("hanging", events);
		const container = new ContainerBuilder()
			.registerSingletonFactory("hanging", () => hanging.value)
			.registerSingletonFactory("neverResolved", () => ({}))
			.registerSingletonFactory("plain", () => ({}))
			.build({ maxAsyncDisposalConcurrency: 1 });
		container.get("hanging");
		container.get("plain");

		const error = await rejection(
			container.disposeAsync({ signal: AbortSignal.abort(new Error("late")) }),
		);

		expect((error as DisposalError).failures.map((f) => f.serviceKey)).toEqual([
			"hanging",
		]);
	});

	it("does not list a service without cleanup work below a consumer it stopped waiting for", async () => {
		const events: string[] = [];
		const hanging = gatedCleanup("consumer", events);
		const container = new ContainerBuilder()
			.registerSingletonFactory("plain", () => ({}))
			.registerSingletonFactory("pool", () => ({
				async [Symbol.asyncDispose](): Promise<void> {
					events.push("pool");
				},
			}))
			.registerSingletonFactory(
				"consumer",
				["plain", "pool"],
				() => hanging.value,
			)
			.build();
		container.get("consumer");

		const error = await rejection(
			container.disposeAsync({ signal: AbortSignal.abort(new Error("late")) }),
		);

		expect(events).toEqual(["consumer:start"]);
		expect((error as DisposalError).failures.map((f) => f.serviceKey)).toEqual([
			"pool",
			"consumer",
		]);
	});

	it("adds no abort listener when there is nothing to clean up", async () => {
		const container = new ContainerBuilder()
			.registerScopedFactory("request", () => ({}))
			.build();
		const scope = container.startScope();
		const controller = new AbortController();
		const added = vi.spyOn(controller.signal, "addEventListener");

		await scope.disposeAsync({ signal: controller.signal });

		expect(added).not.toHaveBeenCalled();
	});

	it("leaves no listener on the signal after the disposal", async () => {
		const listeners = new Map<string, Set<() => void>>();
		const signal: DisposalSignal = {
			aborted: false,
			addEventListener(type, listener) {
				const forType = listeners.get(type) ?? new Set();
				forType.add(listener);
				listeners.set(type, forType);
			},
			removeEventListener(type, listener) {
				listeners.get(type)?.delete(listener);
			},
		};
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => ({
				async [Symbol.asyncDispose](): Promise<void> {},
			}))
			.build();
		container.get("pool");

		await container.disposeAsync({ signal });

		expect([...listeners.values()].flatMap((set) => [...set])).toEqual([]);
	});

	it("drops its listener from the signal at the abort while a cleanup still runs", async () => {
		const events: string[] = [];
		const slow = gatedCleanup("slow", events);
		const container = new ContainerBuilder()
			.registerSingletonFactory("slow", () => slow.value)
			.build();
		container.get("slow");
		const controller = new AbortController();

		const disposal = rejection(
			container.disposeAsync({ signal: controller.signal }),
		);
		expect(getEventListeners(controller.signal, "abort")).toHaveLength(1);
		controller.abort(new Error("shutdown limit reached"));

		expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
		slow.settle().finish();
		await disposal;
	});

	it("drops the listener of a waiting call at the abort while the disposal still runs", async () => {
		const events: string[] = [];
		const slow = gatedCleanup("slow", events);
		const container = new ContainerBuilder()
			.registerSingletonFactory("slow", () => slow.value)
			.build();
		container.get("slow");
		const first = container.disposeAsync();
		const controller = new AbortController();

		const second = rejection(
			container.disposeAsync({ signal: controller.signal }),
		);
		expect(getEventListeners(controller.signal, "abort")).toHaveLength(1);
		controller.abort(new Error("shutdown limit reached"));

		expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
		await second;
		slow.settle().finish();
		await first;
	});
});

describe("dependencies of a consumer that an aborted disposal stopped waiting for", () => {
	const recorded = (name: string, events: string[]) => ({
		async [Symbol.asyncDispose](): Promise<void> {
			events.push(name);
		},
	});

	it("are cleaned up in the background once that consumer finished, in order", async () => {
		const events: string[] = [];
		const hanging = gatedCleanup("consumer", events);
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => recorded("pool", events))
			.registerSingletonFactory("repo", ["pool"], () =>
				recorded("repo", events),
			)
			.registerSingletonFactory("consumer", ["repo"], () => hanging.value)
			.build();
		container.get("consumer");
		const controller = new AbortController();
		const disposal = rejection(
			container.disposeAsync({ signal: controller.signal }),
		);
		await flushMicrotasks();
		controller.abort(new Error("shutdown limit reached"));
		await disposal;
		expect(events).toEqual(["consumer:start"]);

		hanging.settle().finish();
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(events).toEqual(["consumer:start", "consumer:end", "repo", "pool"]);
	});

	it("stay open while that consumer never finishes", async () => {
		const events: string[] = [];
		const hanging = gatedCleanup("consumer", events);
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => recorded("pool", events))
			.registerSingletonFactory("consumer", ["pool"], () => hanging.value)
			.build();
		container.get("consumer");
		const controller = new AbortController();
		const disposal = rejection(
			container.disposeAsync({ signal: controller.signal }),
		);
		await flushMicrotasks();
		controller.abort(new Error("shutdown limit reached"));
		await disposal;
		await new Promise((resolve) => setTimeout(resolve, 10));

		expect(events).toEqual(["consumer:start"]);
	});

	it("report a later cleanup failure as UNAWAITED_CLEANUP_FAILED", async () => {
		const events: string[] = [];
		const reported: DiagnosticEvent[] = [];
		const hanging = gatedCleanup("consumer", events);
		const failure = new Error("pool close failed");
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => ({
				async [Symbol.asyncDispose](): Promise<void> {
					throw failure;
				},
			}))
			.registerSingletonFactory("consumer", ["pool"], () => hanging.value)
			.build({ diagnostics: { listener: (event) => reported.push(event) } });
		container.get("consumer");
		const controller = new AbortController();
		const disposal = rejection(
			container.disposeAsync({ signal: controller.signal }),
		);
		await flushMicrotasks();
		controller.abort(new Error("shutdown limit reached"));
		await disposal;

		hanging.settle().finish();
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(reported).toContainEqual(
			expect.objectContaining({
				code: "UNAWAITED_CLEANUP_FAILED",
				serviceKey: "pool",
				error: failure,
			}),
		);
	});

	it("are cleaned up once a pending async consumer without a cleanup hook settles", async () => {
		let releases = 0;
		let finishCreation: () => void = () => undefined;
		const container = new ContainerBuilder()
			.registerScopedFactory("uow", () => ({
				async [Symbol.asyncDispose](): Promise<void> {
					releases++;
				},
			}))
			.registerScopedFactory("repo", ["uow"], async (uow) => {
				await new Promise<void>((resolve) => {
					finishCreation = resolve;
				});
				return { uow };
			})
			.build();
		const scope = container.startScope();
		scope.get("repo").catch(() => undefined);
		const controller = new AbortController();
		const disposal = rejection(
			scope.disposeAsync({ signal: controller.signal }),
		);
		await flushMicrotasks();
		controller.abort(new Error("request deadline"));
		await disposal;
		expect(releases).toBe(0);

		finishCreation();
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(releases).toBe(1);
	});

	it("do not start in a scope once its root started its disposal", async () => {
		const events: string[] = [];
		const hanging = gatedCleanup("consumer", events);
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => recorded("pool", events))
			.registerScopedFactory("connection", ["pool"], () =>
				recorded("connection", events),
			)
			.registerScopedFactory("consumer", ["connection"], () => hanging.value)
			.build();
		const scope = container.startScope();
		scope.get("consumer");
		const controller = new AbortController();
		const disposal = rejection(
			scope.disposeAsync({ signal: controller.signal }),
		);
		await flushMicrotasks();
		controller.abort(new Error("request deadline"));
		await disposal;

		await container.disposeAsync();
		hanging.settle().finish();
		await new Promise((resolve) => setTimeout(resolve, 0));

		// The pool is closed, so the connection must not try to return to it.
		expect(events).toEqual(["consumer:start", "pool", "consumer:end"]);
	});

	it.each([
		["starts", false],
		["does not start", true],
	] as const)("%s a waiting scope cleanup when a slot frees, depending on whether the root closed", async (_, rootClosed) => {
		const events: string[] = [];
		const hanging = gatedCleanup("hanging", events);
		const container = new ContainerBuilder()
			.registerScopedFactory("hanging", () => hanging.value)
			.registerScopedFactory("waiting", () => recorded("waiting", events))
			.build({ maxAsyncDisposalConcurrency: 1 });
		const scope = container.startScope();
		scope.get("hanging");
		scope.get("waiting");
		const controller = new AbortController();
		const disposal = rejection(
			scope.disposeAsync({ signal: controller.signal }),
		);
		await flushMicrotasks();
		controller.abort(new Error("request deadline"));
		await disposal;
		if (rootClosed) {
			await container.disposeAsync();
		}

		hanging.settle().finish();
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(events).toEqual(
			rootClosed
				? ["hanging:start", "hanging:end"]
				: ["hanging:start", "hanging:end", "waiting"],
		);
	});

	it.each([
		["starts", false],
		["does not start", true],
	] as const)("%s the hook of a Promise value that settles late, depending on whether the root closed", async (_, rootClosed) => {
		const events: string[] = [];
		const connection = Promise.withResolvers<{ dispose(): void }>();
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => recorded("pool", events))
			.registerScopedFactory("connection", ["pool"], () => connection.promise)
			.build();
		const scope = container.startScope();
		void scope.get("connection");
		await rejection(
			scope.disposeAsync({
				signal: AbortSignal.abort(new Error("request deadline")),
			}),
		);
		if (rootClosed) {
			await container.disposeAsync();
		}

		connection.resolve(recorded("connection", events));
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(events).toEqual([rootClosed ? "pool" : "connection"]);
	});
});
