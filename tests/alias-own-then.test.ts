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
});
