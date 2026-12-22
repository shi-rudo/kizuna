import { describe, expect, it, vi } from "vitest";
import { ContainerBuilder } from "../src/api/container-builder";
import {
	ContainerDisposedError,
	DisposalError,
	DisposalInProgressError,
} from "../src/core/errors";

class AsyncDisposableService {
	disposed = false;
	disposeCalls = 0;
	disposeResolvedAt: number | null = null;

	async dispose(): Promise<void> {
		this.disposeCalls++;
		// Simulate async cleanup (e.g. await pool.end())
		await new Promise((resolve) => setTimeout(resolve, 10));
		this.disposed = true;
		this.disposeResolvedAt = Date.now();
	}
}

class SyncDisposableService {
	disposed = false;
	dispose(): void {
		this.disposed = true;
	}
}

class SymbolAsyncDisposableService {
	disposed = false;
	async [Symbol.asyncDispose](): Promise<void> {
		await new Promise((resolve) => setTimeout(resolve, 5));
		this.disposed = true;
	}
}

class NonDisposableService {
	value = 42;
}

class ThrowingAsyncDisposable {
	async dispose(): Promise<void> {
		throw new Error("async dispose boom");
	}
}

describe("disposeAsync()", () => {
	it("awaits a service-owned async dispose before resolving", async () => {
		const container = new ContainerBuilder()
			.registerSingleton("service", AsyncDisposableService)
			.build();

		const svc = container.get("service");
		expect(svc.disposed).toBe(false);

		await container.disposeAsync();
		expect(svc.disposed).toBe(true);
		expect(svc.disposeCalls).toBe(1);
	});

	it("awaits multiple async disposals in parallel", async () => {
		const events: string[] = [];
		const cleanedUp = (name: string) => ({
			[Symbol.asyncDispose]: async () => {
				events.push(`start:${name}`);
				await Promise.resolve();
				events.push(`end:${name}`);
			},
		});
		const container = new ContainerBuilder()
			.registerSingletonFactory("a", () => cleanedUp("a"))
			.registerSingletonFactory("b", () => cleanedUp("b"))
			.build();
		container.get("a");
		container.get("b");

		await container.disposeAsync();

		// Both cleanups start before either of them ends.
		expect(events.map((event) => event.split(":")[0])).toEqual([
			"start",
			"start",
			"end",
			"end",
		]);
	});

	it("continues disposing other services before it reports a rejection", async () => {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

		const container = new ContainerBuilder()
			.registerSingleton("bad", ThrowingAsyncDisposable)
			.registerSingleton("good", AsyncDisposableService)
			.build();

		container.get("bad");
		const good = container.get("good");

		await expect(container.disposeAsync()).rejects.toMatchObject({
			errors: [expect.objectContaining({ message: "async dispose boom" })],
		});
		expect(good.disposed).toBe(true);
		expect(errorSpy).not.toHaveBeenCalled();
		expect(warnSpy).not.toHaveBeenCalled();

		errorSpy.mockRestore();
		warnSpy.mockRestore();
	});

	it("is idempotent — second call is a no-op", async () => {
		const container = new ContainerBuilder()
			.registerSingleton("service", AsyncDisposableService)
			.build();

		const svc = container.get("service");
		await container.disposeAsync();
		expect(svc.disposeCalls).toBe(1);

		await container.disposeAsync();
		expect(svc.disposeCalls).toBe(1);
	});

	it("marks the container disposed (subsequent get() throws)", async () => {
		const container = new ContainerBuilder()
			.registerSingleton("service", NonDisposableService)
			.build();

		await container.disposeAsync();
		expect(() => container.get("service")).toThrow(/disposed container/);
	});

	it("handles sync-only dispose methods correctly", async () => {
		const container = new ContainerBuilder()
			.registerSingleton("service", SyncDisposableService)
			.build();

		const svc = container.get("service");
		await container.disposeAsync();
		expect(svc.disposed).toBe(true);
	});

	it("handles services without any dispose method", async () => {
		const container = new ContainerBuilder()
			.registerSingleton("service", NonDisposableService)
			.build();

		container.get("service");
		await expect(container.disposeAsync()).resolves.toBeUndefined();
	});

	it("prefers Symbol.asyncDispose over dispose()", async () => {
		const container = new ContainerBuilder()
			.registerSingleton("service", SymbolAsyncDisposableService)
			.build();

		const svc = container.get("service");
		await container.disposeAsync();
		expect(svc.disposed).toBe(true);
	});

	it("disposes scoped instances asynchronously", async () => {
		const container = new ContainerBuilder()
			.registerScoped("service", AsyncDisposableService)
			.build();

		const scope = container.startScope();
		const svc = scope.get("service");

		await scope.disposeAsync();
		expect(svc.disposed).toBe(true);
	});

	it("disposes multi-registrations asynchronously", async () => {
		const container = new ContainerBuilder()
			.addSingleton("services", AsyncDisposableService)
			.addSingleton("services", AsyncDisposableService)
			.build();

		const instances = container.getAll("services");
		expect(instances).toHaveLength(2);

		await container.disposeAsync();
		for (const svc of instances) {
			expect(svc.disposed).toBe(true);
		}
	});
});

/** A service whose async cleanup ends only when the test finishes or fails it. */
class GatedCleanup {
	finished = false;
	private settle: { finish(): void; fail(error: Error): void } | undefined;

	async [Symbol.asyncDispose](): Promise<void> {
		await new Promise<void>((resolve, reject) => {
			this.settle = { finish: resolve, fail: reject };
		});
		this.finished = true;
	}

	finish(): void {
		this.settle?.finish();
	}

	fail(error: Error): void {
		this.settle?.fail(error);
	}
}

const outcome = (promise: Promise<void>): Promise<unknown> =>
	promise.then(
		() => "resolved",
		(error: unknown) => error,
	);

const flushMicrotasks = async (): Promise<void> => {
	for (let round = 0; round < 10; round++) {
		await Promise.resolve();
	}
};

const settledWithin = (
	promise: Promise<unknown>,
	milliseconds: number,
): Promise<"settled" | "pending"> =>
	Promise.race([
		promise.then(
			() => "settled" as const,
			() => "settled" as const,
		),
		new Promise<"pending">((resolve) =>
			setTimeout(() => resolve("pending"), milliseconds),
		),
	]);

/**
 * A value whose cleanup hook awaits disposeAsync() of its own container, at
 * once or after another await.
 */
const disposesItsContainer = (
	current: { disposeAsync(): Promise<void> },
	afterAnAwait = false,
) => ({
	async [Symbol.asyncDispose](): Promise<void> {
		if (afterAnAwait) {
			await Promise.resolve();
		}
		await current.disposeAsync();
	},
});

describe("a cleanup hook that calls disposeAsync() of its own container", () => {
	it("returns at once when the hook starts in a dependency group", async () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("host", (current) =>
				disposesItsContainer(current),
			)
			.registerSingletonFactory(
				"consumer",
				(current) => {
					current.get("host");
					return { async [Symbol.asyncDispose](): Promise<void> {} };
				},
				"host",
			)
			.build();
		container.get("consumer");

		const result = await settledWithin(container.disposeAsync(), 100);

		expect(result).toBe("settled");
	});

	it("returns at once when the hook waited for a free cleanup slot", async () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("first", () => ({
				async [Symbol.asyncDispose](): Promise<void> {},
			}))
			.registerSingletonFactory("host", (current) =>
				disposesItsContainer(current),
			)
			.build({ maxAsyncDisposalConcurrency: 1 });
		container.get("first");
		container.get("host");

		const result = await settledWithin(container.disposeAsync(), 100);

		expect(result).toBe("settled");
	});

	it("returns at once when the hook of a Promise value calls it before its first await", async () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("host", async (current) =>
				disposesItsContainer(current),
			)
			.build();
		await container.get("host");

		const disposal = container.disposeAsync();
		const result = await settledWithin(disposal, 100);
		expect(result).toBe("settled");
		await expect(disposal).resolves.toBeUndefined();
	});

	it("returns at once when the hook of a scoped Promise value calls disposeAsync() of its scope", async () => {
		const container = new ContainerBuilder()
			.registerScopedFactory("session", async (current) =>
				disposesItsContainer(current),
			)
			.build();
		const scope = container.startScope();
		await scope.get("session");

		const disposal = scope.disposeAsync();
		const result = await settledWithin(disposal, 100);
		expect(result).toBe("settled");
		await expect(disposal).resolves.toBeUndefined();
	});

	it("returns at once when the hook of a value that a factory returned after it disposed the container calls it", async () => {
		let disposal: Promise<void> = Promise.resolve();
		const container = new ContainerBuilder()
			.registerSingletonFactory("host", (current) => {
				disposal = current.disposeAsync();
				return disposesItsContainer(current);
			})
			.build();
		expect(() => container.get("host")).toThrow(ContainerDisposedError);

		const result = await settledWithin(disposal, 100);

		expect(result).toBe("settled");
		await expect(disposal).resolves.toBeUndefined();
	});

	it("returns at once when the hook of such a late value waits for a free cleanup slot", async () => {
		let disposal: Promise<void> = Promise.resolve();
		const container = new ContainerBuilder()
			.registerSingletonFactory("first", () => ({
				async [Symbol.asyncDispose](): Promise<void> {},
			}))
			.registerSingletonFactory("host", (current) => {
				disposal = current.disposeAsync();
				return disposesItsContainer(current);
			})
			.build({ maxAsyncDisposalConcurrency: 1 });
		container.get("first");
		expect(() => container.get("host")).toThrow(ContainerDisposedError);

		const result = await settledWithin(disposal, 100);

		expect(result).toBe("settled");
		await expect(disposal).resolves.toBeUndefined();
	});

	it("still waits for another container whose hook only started this disposal", async () => {
		let seenFinished: boolean | undefined;
		let laterDisposal: Promise<void> = Promise.resolve();
		const later = new ContainerBuilder()
			.registerSingletonFactory("late", async () => ({
				async [Symbol.asyncDispose](): Promise<void> {
					await starter.disposeAsync();
					seenFinished = resource.finished;
				},
			}))
			.build();
		await later.get("late");
		const starter = new ContainerBuilder()
			.registerSingleton("resource", GatedCleanup)
			.registerSingletonFactory("starter", () => ({
				async [Symbol.asyncDispose](): Promise<void> {
					laterDisposal = later.disposeAsync();
				},
			}))
			.build();
		const resource = starter.get("resource");
		starter.get("starter");
		const starterDisposal = starter.disposeAsync();

		await flushMicrotasks();
		resource.finish();
		await starterDisposal;
		await laterDisposal;

		expect(seenFinished).toBe(true);
	});

	it("never finishes when the hook of a Promise value calls it after an await", async () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("host", async (current) =>
				disposesItsContainer(current, true),
			)
			.build();
		await container.get("host");

		const result = await settledWithin(container.disposeAsync(), 100);

		expect(result).toBe("pending");
	});

	it("still waits when the hook calls disposeAsync() of another running container", async () => {
		const other = new ContainerBuilder()
			.registerSingleton("resource", GatedCleanup)
			.build();
		const resource = other.get("resource");
		const otherDisposal = other.disposeAsync();
		const container = new ContainerBuilder()
			.registerSingletonFactory("host", () => ({
				async [Symbol.asyncDispose](): Promise<void> {
					await other.disposeAsync();
				},
			}))
			.build();
		container.get("host");

		const result = await settledWithin(container.disposeAsync(), 100);

		expect(result).toBe("pending");
		resource.finish();
		await otherDisposal;
	});

	it("never finishes when the hook calls it after an await", async () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("host", (current) =>
				disposesItsContainer(current, true),
			)
			.build();
		container.get("host");

		const result = await settledWithin(container.disposeAsync(), 100);

		expect(result).toBe("pending");
	});
});

describe("concurrent disposeAsync() calls", () => {
	it("does not settle a second call before the running cleanup finishes", async () => {
		const container = new ContainerBuilder()
			.registerSingleton("resource", GatedCleanup)
			.build();
		const resource = container.get("resource");
		const first = container.disposeAsync();
		let secondSettled = false;
		const second = container.disposeAsync().then(() => {
			secondSettled = true;
		});

		await flushMicrotasks();

		expect(secondSettled).toBe(false);
		resource.finish();
		await Promise.all([first, second]);
	});

	it("settles every concurrent call once the cleanup finishes", async () => {
		const container = new ContainerBuilder()
			.registerSingleton("resource", GatedCleanup)
			.build();
		const resource = container.get("resource");
		const calls = [container.disposeAsync(), container.disposeAsync()];
		await flushMicrotasks();

		resource.finish();

		await expect(Promise.all(calls)).resolves.toEqual([undefined, undefined]);
		expect(resource.finished).toBe(true);
	});

	it("rejects every concurrent call with the same DisposalError", async () => {
		const container = new ContainerBuilder()
			.registerSingleton("resource", GatedCleanup)
			.build();
		const resource = container.get("resource");
		const first = outcome(container.disposeAsync());
		const second = outcome(container.disposeAsync());
		await flushMicrotasks();

		resource.fail(new Error("close failed"));

		const [firstError, secondError] = await Promise.all([first, second]);
		expect(firstError).toBeInstanceOf(DisposalError);
		expect(secondError).toBe(firstError);
	});

	it("reports one finished disposal when disposeAsync() is called again after it settled", async () => {
		const disposed: unknown[] = [];
		const container = new ContainerBuilder()
			.registerSingleton("resource", SyncDisposableService)
			.build({
				diagnostics: {
					level: "debug",
					listener: (event) => {
						if (event.code === "CONTAINER_DISPOSED") {
							disposed.push(event.mode);
						}
					},
				},
			});
		container.get("resource");

		await container.disposeAsync();
		await container.disposeAsync();

		expect(disposed).toEqual(["async"]);
	});

	it("resolves a call after a failed disposal without running cleanup again", async () => {
		const container = new ContainerBuilder()
			.registerSingleton("resource", GatedCleanup)
			.build();
		const resource = container.get("resource");
		const failed = outcome(container.disposeAsync());
		await flushMicrotasks();
		resource.fail(new Error("close failed"));
		await failed;

		const later = container.disposeAsync();

		await expect(later).resolves.toBeUndefined();
	});
});

describe("Symbol.dispose / Symbol.asyncDispose on container", () => {
	it("exposes Symbol.dispose as alias for dispose()", () => {
		const container = new ContainerBuilder()
			.registerSingleton("service", SyncDisposableService)
			.build();

		const svc = container.get("service");
		(container as Disposable)[Symbol.dispose]();
		expect(svc.disposed).toBe(true);
	});

	it("exposes Symbol.asyncDispose as alias for disposeAsync()", async () => {
		const container = new ContainerBuilder()
			.registerSingleton("service", AsyncDisposableService)
			.build();

		const svc = container.get("service");
		await (container as AsyncDisposable)[Symbol.asyncDispose]();
		expect(svc.disposed).toBe(true);
	});

	it("supports `using` syntax with sync disposal", () => {
		const container = new ContainerBuilder()
			.registerSingleton("service", SyncDisposableService)
			.build();

		const svc = container.get("service");

		{
			using _ = container as Disposable;
			// Container in use here
		}

		expect(svc.disposed).toBe(true);
	});

	it("supports `await using` syntax with async disposal", async () => {
		const container = new ContainerBuilder()
			.registerSingleton("service", AsyncDisposableService)
			.build();

		const svc = container.get("service");

		{
			await using _ = container as AsyncDisposable;
			// Container in use here
		}

		expect(svc.disposed).toBe(true);
	});
});

const thrownBy = (action: () => unknown): unknown => {
	try {
		action();
	} catch (error) {
		return error;
	}
	return undefined;
};

describe("dispose() while disposeAsync() runs", () => {
	it("throws DISPOSAL_IN_PROGRESS while the cleanup still runs", async () => {
		const container = new ContainerBuilder()
			.registerSingleton("resource", GatedCleanup)
			.build();
		const resource = container.get("resource");
		const running = container.disposeAsync();

		const error = thrownBy(() => container.dispose());

		expect(error).toBeInstanceOf(DisposalInProgressError);
		expect(error).toMatchObject({
			code: "DISPOSAL_IN_PROGRESS",
			name: "DisposalInProgressError",
		});
		expect(resource.finished).toBe(false);
		resource.finish();
		await running;
	});

	it("throws DISPOSAL_IN_PROGRESS for a scope whose cleanup still runs", async () => {
		const container = new ContainerBuilder()
			.registerScoped("resource", GatedCleanup)
			.build();
		const scope = container.startScope();
		const resource = scope.get("resource");
		const running = scope.disposeAsync();

		const error = thrownBy(() => scope.dispose());

		expect(error).toBeInstanceOf(DisposalInProgressError);
		resource.finish();
		await running;
	});

	it("returns when a cleanup hook in a dependency group calls it before its first await", async () => {
		let error: unknown = "not called";
		const container = new ContainerBuilder()
			.registerSingletonFactory("host", (current) => ({
				async [Symbol.asyncDispose](): Promise<void> {
					error = thrownBy(() => current.dispose());
				},
			}))
			.registerSingletonFactory(
				"consumer",
				(current) => {
					current.get("host");
					return { async [Symbol.asyncDispose](): Promise<void> {} };
				},
				"host",
			)
			.build();
		container.get("consumer");

		await container.disposeAsync();

		expect(error).toBeUndefined();
	});

	it("returns when the hook of a Promise value calls it before its first await", async () => {
		let error: unknown = "not called";
		const container = new ContainerBuilder()
			.registerSingletonFactory("host", async (current) => ({
				async [Symbol.asyncDispose](): Promise<void> {
					error = thrownBy(() => current.dispose());
				},
			}))
			.build();
		await container.get("host");

		await container.disposeAsync();

		expect(error).toBeUndefined();
	});

	it("fails the disposal when a cleanup hook calls it after an await", async () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("host", (current) => ({
				async [Symbol.asyncDispose](): Promise<void> {
					await Promise.resolve();
					current.dispose();
				},
			}))
			.build();
		container.get("host");

		const error = await container.disposeAsync().then(
			() => undefined,
			(failure: unknown) => failure,
		);

		expect(error).toBeInstanceOf(DisposalError);
		expect((error as DisposalError).errors).toEqual([
			expect.any(DisposalInProgressError),
		]);
	});

	it("returns when a listener calls it for the event of the finished cleanup", async () => {
		const errors: unknown[] = [];
		const container: { dispose(): void; disposeAsync(): Promise<void> } =
			new ContainerBuilder()
				.registerSingleton("service", SymbolAsyncDisposableService)
				.build({
					diagnostics: {
						level: "debug",
						listener: (event) => {
							if (event.code === "CONTAINER_DISPOSED") {
								container.dispose();
							}
						},
						onListenerError: (error) => errors.push(error),
					},
				});

		await container.disposeAsync();

		expect(errors).toEqual([]);
	});

	it("stays a no-op after the cleanup settled", async () => {
		const container = new ContainerBuilder()
			.registerSingleton("service", SymbolAsyncDisposableService)
			.build();
		container.get("service");
		await container.disposeAsync();

		const error = thrownBy(() => container.dispose());

		expect(error).toBeUndefined();
	});
});
