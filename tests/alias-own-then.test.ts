import { describe, expect, it } from "vitest";
import { ContainerBuilder } from "../src";

/** The alias check must read a Promise as `await` and the cleanup do. */
describe("a dependency Promise that gets its own then", () => {
	it("is cleaned up once when a consumer returns the same value", async () => {
		let closed = 0;
		const connection = {
			[Symbol.asyncDispose]: async () => {
				closed++;
			},
		};
		// Without a visible then, the lifecycle stores the Promise itself.
		const raw = Promise.resolve(connection);
		// biome-ignore lint/suspicious/noThenProperty: the own then is the case
		Object.defineProperty(raw, "then", {
			value: undefined,
			configurable: true,
		});
		const container = new ContainerBuilder()
			.registerSingletonFactory("db", () => raw)
			.registerSingletonFactory("repo", async (provider) => {
				const db = provider.get("db");
				// biome-ignore lint/suspicious/noThenProperty: the own then is the case
				Object.defineProperty(db, "then", {
					configurable: true,
					value: (onFulfilled: (value: unknown) => unknown) =>
						Promise.resolve().then(() => onFulfilled({ other: true })),
				});
				return await db;
			})
			.build();
		await container.get("repo");

		await container.disposeAsync();

		expect(closed).toBe(1);
	});

	it.each([
		["returns it", async (db: unknown) => db],
		["combines it", async (db: unknown) => (await Promise.all([db]))[0]],
	])("keeps the value of the own then shared when a consumer %s", async (_, use) => {
		let closed = 0;
		const shared = {
			[Symbol.asyncDispose]: async () => {
				closed++;
			},
		};
		const raw = Promise.resolve({ other: true });
		// biome-ignore lint/suspicious/noThenProperty: the own then is the case
		Object.defineProperty(raw, "then", {
			value: undefined,
			configurable: true,
		});
		const container = new ContainerBuilder()
			.registerSingletonFactory("db", () => raw)
			.registerScopedFactory("repo", (provider) => use(provider.get("db")))
			.build();
		const db = container.get("db");
		// biome-ignore lint/suspicious/noThenProperty: the own then is the case
		Object.defineProperty(db, "then", {
			configurable: true,
			value: (onFulfilled: (value: unknown) => unknown) =>
				Promise.resolve().then(() => onFulfilled(shared)),
		});
		const scope = container.startScope();
		expect(await scope.get("repo")).toBe(shared);

		await scope.disposeAsync();

		expect(closed).toBe(0);
	});

	it("does not start a value once more that became a lazy thenable", async () => {
		let starts = 0;
		const query: Record<string, unknown> = {};
		const container = new ContainerBuilder()
			.registerSingletonFactory("query", () => query)
			.registerSingletonFactory("repo", async (provider) => ({
				row: await provider.get("query"),
			}))
			.build();
		container.get("query");
		// biome-ignore lint/suspicious/noThenProperty: a lazy query
		query.then = (onFulfilled: (value: string) => unknown) => {
			starts++;
			onFulfilled("row");
		};

		await container.get("repo");

		// One start by the consumer and one by the alias check.
		expect(starts).toBe(2);
	});

	it("keeps the value of the own then shared when the Promise is borrowed", async () => {
		let closed = 0;
		const shared = {
			[Symbol.asyncDispose]: async () => {
				closed++;
			},
		};
		const raw = Promise.resolve({ other: true });
		// biome-ignore lint/suspicious/noThenProperty: the own then is the case
		Object.defineProperty(raw, "then", {
			value: undefined,
			configurable: true,
		});
		const source = new ContainerBuilder()
			.registerSingletonFactory("db", () => raw)
			.build();
		const db = source.get("db");
		// biome-ignore lint/suspicious/noThenProperty: the own then is the case
		Object.defineProperty(db, "then", {
			configurable: true,
			value: (onFulfilled: (value: unknown) => unknown) =>
				Promise.resolve().then(() => onFulfilled(shared)),
		});
		const borrower = new ContainerBuilder()
			.borrowSingletonFrom(source, "db")
			.registerScopedFactory("repo", async () => db as unknown)
			.build();
		borrower.get("db");
		await new Promise((resolve) => setTimeout(resolve, 0));
		const scope = borrower.startScope();
		expect(await scope.get("repo")).toBe(shared);

		await scope.disposeAsync();

		expect(closed).toBe(0);
	});

	it("does not start the own then of a Promise subclass once more", async () => {
		class Query extends Promise<unknown> {}
		let starts = 0;
		const query = Query.resolve("row");
		// biome-ignore lint/suspicious/noThenProperty: the own then is the case
		Object.defineProperty(query, "then", {
			value: undefined,
			configurable: true,
		});
		const container = new ContainerBuilder()
			.registerSingletonFactory("query", () => query)
			.registerSingletonFactory("repo", async (provider) => {
				provider.get("query");
			})
			.build();
		container.get("query");
		// biome-ignore lint/suspicious/noThenProperty: the own then is the case
		Object.defineProperty(query, "then", {
			configurable: true,
			value: (onFulfilled: (value: unknown) => unknown) => {
				starts++;
				onFulfilled("row");
			},
		});

		await container.get("repo");
		await new Promise((resolve) => setTimeout(resolve, 0));

		// The alias check reads it once with await.
		expect(starts).toBe(1);
	});
});
