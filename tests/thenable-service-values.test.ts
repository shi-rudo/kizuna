import { describe, expect, it } from "vitest";
import { ContainerBuilder } from "../src";

/** A function that is also a thenable and rejects with `error`. */
const rejectingCallableThenable = (error: Error) =>
	Object.assign(() => undefined, {
		// biome-ignore lint/suspicious/noThenProperty: the test needs a thenable function
		then(
			_resolve: (value: unknown) => void,
			reject: (reason: unknown) => void,
		) {
			reject(error);
		},
	});

describe("a service value whose then getter throws", () => {
	it("is a plain value that dispose() cleans up", () => {
		let cleanups = 0;
		const value = {
			// biome-ignore lint/suspicious/noThenProperty: the test needs a then getter
			get then(): never {
				throw new Error("then is not readable");
			},
			dispose(): void {
				cleanups++;
			},
		};
		const container = new ContainerBuilder()
			.registerSingletonFactory("value", () => value)
			.build();

		expect(container.get("value")).toBe(value);
		container.dispose();

		expect(cleanups).toBe(1);
	});
});

describe("a callable thenable", () => {
	it("that a diagnostics listener returns reports its rejection to onListenerError", async () => {
		const failure = new Error("transport down");
		const reported: unknown[] = [];
		const container = new ContainerBuilder()
			.registerSingletonFactory("value", () => ({}))
			.build({
				diagnostics: {
					level: "debug",
					listener: () => rejectingCallableThenable(failure),
					onListenerError: (error) => {
						reported.push(error);
					},
				},
			});

		container.get("value");
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(reported.length).toBeGreaterThan(0);
		expect(reported.every((error) => error === failure)).toBe(true);
	});

	it("that a singleton factory returns leaves the cache when it rejects", async () => {
		const failure = new Error("pool unavailable");
		let attempts = 0;
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => {
				attempts++;
				return attempts === 1
					? rejectingCallableThenable(failure)
					: Promise.resolve("ready");
			})
			.build();

		await expect(container.get("pool")).rejects.toBe(failure);
		await expect(container.get("pool")).resolves.toBe("ready");
		expect(attempts).toBe(2);
		await container.disposeAsync();
	});
});

describe("a thenable whose then method throws", () => {
	it("makes the resolved Promise reject and lets the next request retry", async () => {
		const failure = new Error("then failed");
		let attempts = 0;
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => {
				attempts++;
				return attempts === 1
					? {
							// biome-ignore lint/suspicious/noThenProperty: the test needs a thenable
							then(): never {
								throw failure;
							},
						}
					: Promise.resolve("ready");
			})
			.build();

		const first = container.get("pool") as Promise<unknown>;
		const outcome = await Promise.race([
			first.then(
				() => "fulfilled",
				(error: unknown) => error,
			),
			new Promise((resolve) => setTimeout(() => resolve("pending"), 20)),
		]);

		expect(outcome).toBe(failure);
		await expect(container.get("pool")).resolves.toBe("ready");
		expect(attempts).toBe(2);
		await container.disposeAsync();
	});
});

describe("a dependency that is a Promise whose own then is not callable", () => {
	it("lets an async consumer resolve", async () => {
		const dependency = Promise.resolve("ready");
		// biome-ignore lint/suspicious/noThenProperty: the test hides the inherited then
		Object.defineProperty(dependency, "then", {
			value: undefined,
			configurable: true,
		});
		const container = new ContainerBuilder()
			.registerSingletonFactory("dependency", () => dependency)
			.registerSingletonFactory("consumer", ["dependency"], async () => "value")
			.build();

		expect(container.get("dependency")).toBe(dependency);
		await expect(container.get("consumer")).resolves.toBe("value");
		await container.disposeAsync();
	});

	it("leaves the value it settles to to an async consumer that returns it", async () => {
		let cleanups = 0;
		const pool = {
			dispose() {
				cleanups++;
			},
		};
		const dependency = Promise.resolve(pool);
		// biome-ignore lint/suspicious/noThenProperty: the test hides the inherited then
		Object.defineProperty(dependency, "then", {
			value: undefined,
			configurable: true,
		});
		const container = new ContainerBuilder()
			.registerSingletonFactory("dependency", () => dependency)
			.registerSingletonFactory("consumer", ["dependency"], async () => pool)
			.build();
		container.get("dependency");
		await container.get("consumer");

		await container.disposeAsync();

		// The dependency is a plain value for Kizuna, so the consumer got the
		// pool in another way and owns it.
		expect(cleanups).toBe(1);
	});
});
