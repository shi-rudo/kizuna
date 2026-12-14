import { afterEach, describe, expect, it } from "vitest";
import { ContainerBuilder, DisposalError } from "../src";

let stopRecording: (() => unknown[]) | undefined;

/**
 * Records unhandled rejections in place of the other listeners until the
 * returned function restores them.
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

/**
 * A Promise that a singleton returns as a plain value: its own `then` hides
 * the inherited one. Setting `failing` replaces it with a `then` that throws.
 */
const dependencyWithOwnThen = (settled: unknown = "ready") => {
	const value = Promise.resolve(settled);
	const setThen = (then: unknown): void => {
		// biome-ignore lint/suspicious/noThenProperty: the test controls the then of a dependency
		Object.defineProperty(value, "then", {
			value: then,
			configurable: true,
		});
	};
	setThen(undefined);
	return {
		value,
		failing(): void {
			setThen(() => {
				throw new Error("then failed");
			});
		},
		restore(): void {
			setThen(undefined);
		},
		/** Makes the dependency an ordinary Promise again. */
		release(): void {
			delete (value as { then?: unknown }).then;
		},
	};
};

describe("an async factory with a dependency whose then throws", () => {
	it("delivers a rejection of the factory Promise to the caller only", async () => {
		const stop = recordUnhandledRejections();
		const dependency = dependencyWithOwnThen();
		const failure = new Error("connection refused");
		const container = new ContainerBuilder()
			.registerSingletonFactory("dependency", () => dependency.value)
			.registerSingletonFactory("client", ["dependency"], async () => {
				await new Promise((resolve) => setTimeout(resolve, 0));
				throw failure;
			})
			.build();
		container.get("dependency");
		dependency.failing();

		let client: Promise<unknown> | undefined;
		try {
			client = container.get("client");
		} finally {
			dependency.restore();
		}
		await expect(client).rejects.toBe(failure);
		await new Promise((resolve) => setTimeout(resolve, 5));

		expect(stop()).toEqual([]);
		await container.disposeAsync();
	});

	it("cleans up the fulfilled value with disposeAsync()", async () => {
		let cleanups = 0;
		const dependency = dependencyWithOwnThen();
		const container = new ContainerBuilder()
			.registerSingletonFactory("dependency", () => dependency.value)
			.registerSingletonFactory("client", ["dependency"], async () => ({
				dispose(): void {
					cleanups++;
				},
			}))
			.build();
		container.get("dependency");
		dependency.failing();

		let client: Promise<unknown> | undefined;
		try {
			client = container.get("client");
		} finally {
			dependency.restore();
		}
		await client;
		await container.disposeAsync();

		expect(cleanups).toBe(1);
	});
});

describe("an async factory that returns the settled value of a dependency whose then throws", () => {
	it("leaves the value to the dependency, which cleans it up once", async () => {
		let cleanups = 0;
		const shared = {
			dispose(): void {
				cleanups++;
			},
		};
		const dependency = dependencyWithOwnThen(shared);
		const container = new ContainerBuilder()
			.registerSingletonFactory("dependency", () => dependency.value)
			.registerSingletonFactory(
				"client",
				["dependency"],
				async (value) => await value,
			)
			.build();
		container.get("dependency");
		dependency.failing();

		let client: Promise<unknown> | undefined;
		try {
			client = container.get("client");
		} finally {
			// The dependency then awaits its Promise and owns the settled value.
			dependency.release();
		}
		expect(await client).toBe(shared);
		await container.disposeAsync();

		expect(cleanups).toBe(1);
	});
});

/**
 * Gives a real Promise an own `then` getter that returns the given answers
 * read by read, then `Promise.prototype.then`. An answer of "throw" throws.
 */
const withThenReads = <T>(
	promise: Promise<T>,
	answers: readonly ("none" | "intrinsic" | "throw")[],
): Promise<T> => {
	let reads = 0;
	// biome-ignore lint/suspicious/noThenProperty: the test controls each read of then
	Object.defineProperty(promise, "then", {
		configurable: true,
		get() {
			const answer = answers[reads++] ?? "intrinsic";
			if (answer === "throw") {
				throw new Error("then failed");
			}
			return answer === "none" ? undefined : Promise.prototype.then;
		},
	});
	return promise;
};

describe("a factory Promise whose then getter throws on a later read", () => {
	it("goes to the caller, and its rejection reaches only the caller", async () => {
		const stop = recordUnhandledRejections();
		const failure = new Error("connection refused");
		const container = new ContainerBuilder()
			.registerSingletonFactory("service", () =>
				withThenReads(Promise.reject(failure), ["none", "intrinsic", "throw"]),
			)
			.build();

		const service = container.get("service");
		await expect(
			Promise.prototype.then.call(service, undefined, (error) => error),
		).resolves.toBe(failure);
		await new Promise((resolve) => setTimeout(resolve, 5));

		expect(stop()).toEqual([]);
		// No rejection observer could attach to the value, so it stays cached,
		// and the disposal reports its rejection.
		const disposal = await container.disposeAsync().catch((error) => error);
		expect(disposal).toBeInstanceOf(DisposalError);
		expect((disposal as DisposalError).errors).toEqual([failure]);
	});

	it("goes to the caller, and disposeAsync() cleans up its value", async () => {
		let cleanups = 0;
		const container = new ContainerBuilder()
			.registerSingletonFactory("service", () =>
				withThenReads(
					Promise.resolve({
						dispose(): void {
							cleanups++;
						},
					}),
					["none", "intrinsic", "throw"],
				),
			)
			.build();

		const service = container.get("service");
		await Promise.prototype.then.call(service, () => undefined);
		await container.disposeAsync();

		expect(cleanups).toBe(1);
	});

	it("is cleaned up after dispose() reports its asynchronous cleanup", async () => {
		let cleanups = 0;
		const container = new ContainerBuilder()
			.registerSingletonFactory("service", () =>
				withThenReads(
					Promise.resolve({
						dispose(): void {
							cleanups++;
						},
					}),
					["none", "none", "intrinsic", "throw"],
				),
			)
			.build();
		container.get("service");

		expect(() => container.dispose()).toThrow(DisposalError);
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(cleanups).toBe(1);
	});
});

describe("a factory Promise that no then can observe", () => {
	it("makes dispose() report cleanup that it cannot wait for", () => {
		const service = withThenReads(Promise.resolve({}), ["none", "none"]);
		Object.defineProperty(service, "constructor", {
			configurable: true,
			get(): never {
				throw new Error("constructor failed");
			},
		});
		const container = new ContainerBuilder()
			.registerSingletonFactory("service", () => service)
			.build();
		container.get("service");

		const error = (() => {
			try {
				container.dispose();
			} catch (caught) {
				return caught;
			}
			return undefined;
		})();

		expect(error).toBeInstanceOf(DisposalError);
		expect((error as DisposalError).errors[0]).toBeInstanceOf(TypeError);
	});
});
