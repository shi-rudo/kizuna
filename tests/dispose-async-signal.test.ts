import { describe, expect, it } from "vitest";
import { ContainerBuilder, type DiagnosticEvent, DisposalError } from "../src";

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

	it("still starts the cleanup of the dependencies of a hook that never settles", async () => {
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

		// A cleanup that starts after the abort runs, but no one waits for it.
		expect(events).toEqual(["consumer:start", "pool"]);
		expect((error as DisposalError).failures.map((f) => f.serviceKey)).toEqual([
			"pool",
			"consumer",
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
});
