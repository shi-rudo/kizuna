import { describe, expect, it } from "vitest";
import { ContainerBuilder, interfaceToken } from "../src";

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

/** A lazy query: awaiting it runs the query. */
class Query {
	static runs = 0;
	disposed = false;
	where(): this {
		return this;
	}
	// biome-ignore lint/suspicious/noThenProperty: the test needs a thenable class
	then<T>(resolve: (rows: string[]) => T): Promise<T> {
		Query.runs++;
		return Promise.resolve(["row"]).then(resolve);
	}
	dispose(): void {
		this.disposed = true;
	}
}

describe("an instance of a registered class that has a then method", () => {
	const QueryToken = interfaceToken<Query>()("QueryToken");

	it.each([
		[
			"a singleton",
			(c: { get(key: "query"): Query }) => c.get("query"),
			"singleton",
		],
		[
			"a scoped service",
			(c: { get(key: "query"): Query }) => c.get("query"),
			"scoped",
		],
		[
			"a transient",
			(c: { get(key: "query"): Query }) => c.get("query"),
			"transient",
		],
	] as const)("is returned as the instance for %s, without running it", async (_, get, lifetime) => {
		Query.runs = 0;
		const builder = new ContainerBuilder();
		const container = (
			lifetime === "singleton"
				? builder.registerSingleton("query", Query)
				: lifetime === "scoped"
					? builder.registerScoped("query", Query)
					: builder.registerTransient("query", Query)
		).build();
		const owner = lifetime === "scoped" ? container.startScope() : container;

		const query = get(owner as never);
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(query).toBeInstanceOf(Query);
		expect(Query.runs).toBe(0);
	});

	it("is returned as the instance for an interface registration", async () => {
		Query.runs = 0;
		const container = new ContainerBuilder()
			.registerSingletonInterface(QueryToken, Query)
			.build();

		const query = container.get(QueryToken);
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(query).toBeInstanceOf(Query);
		expect(Query.runs).toBe(0);
	});

	it("is not run when an async consumer resolves it", async () => {
		Query.runs = 0;
		const container = new ContainerBuilder()
			.registerSingleton("query", Query)
			.registerSingletonFactory("report", async (current) => {
				const query = current.get("query");
				await null;
				return { query };
			})
			.build();

		const report = await container.get("report");

		expect(report.query).toBeInstanceOf(Query);
		expect(Query.runs).toBe(0);
	});

	it("is cleaned up through its own hook, once", async () => {
		const container = new ContainerBuilder()
			.registerSingleton("query", Query)
			.build();
		const query = container.get("query");

		await container.disposeAsync();

		expect(query.disposed).toBe(true);
	});

	it("can still be awaited by the caller", async () => {
		const container = new ContainerBuilder()
			.registerSingleton("query", Query)
			.build();

		expect(await container.get("query")).toEqual(["row"]);
	});

	it("keeps the Promise handling of a constructor that returns a Promise", async () => {
		let cleanups = 0;
		class AsyncResource {
			constructor() {
				// biome-ignore lint/correctness/noConstructorReturn: an async constructor pattern
				return Promise.resolve({
					async [Symbol.asyncDispose](): Promise<void> {
						cleanups++;
					},
				}) as unknown as AsyncResource;
			}
		}
		const container = new ContainerBuilder()
			.registerSingleton("resource", AsyncResource)
			.build();

		await container.get("resource");
		await container.disposeAsync();

		expect(cleanups).toBe(1);
	});

	it("keeps the Promise handling of another registration that a constructor returns", async () => {
		let cleanups = 0;
		class Db {
			async [Symbol.asyncDispose](): Promise<void> {
				cleanups++;
			}
		}
		class Forward {
			constructor(db: Promise<Db>) {
				// biome-ignore lint/correctness/noConstructorReturn: a constructor that forwards its dependency
				return db as unknown as Forward;
			}
		}
		const container = new ContainerBuilder()
			.registerSingletonFactory("db", async () => new Db())
			.registerSingleton("forward", Forward, ["db"])
			.build();

		await container.get("forward");
		await container.disposeAsync();

		expect(cleanups).toBe(1);
	});

	it("keeps the Promise handling of a class that extends Promise", async () => {
		let cleanups = 0;
		class Ready extends Promise<{ dispose(): void }> {
			static get [Symbol.species](): PromiseConstructor {
				return Promise;
			}
			constructor() {
				super((resolve) =>
					resolve({
						dispose(): void {
							cleanups++;
						},
					}),
				);
			}
		}
		const container = new ContainerBuilder()
			.registerSingleton("ready", Ready)
			.build();

		await container.get("ready");
		await container.disposeAsync();

		expect(cleanups).toBe(1);
	});
});
