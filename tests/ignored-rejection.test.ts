import { describe, expect, it } from "vitest";
import { ContainerBuilder } from "../src";
import { unhandledRejectionsOf } from "./support/unhandled-rejections";

const failure = new Error("unavailable");
const failing = () => Promise.reject(failure);

/** The README states that an ignored rejection stays visible to the runtime. */
describe("an ignored rejection of a cached factory Promise", () => {
	it("stays unhandled for a singleton", async () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("db", failing)
			.build();

		const unhandled = await unhandledRejectionsOf(() => {
			container.get("db");
		});

		expect(unhandled).toEqual([failure]);
	});

	it("stays unhandled for a scoped service", async () => {
		const scope = new ContainerBuilder()
			.registerScopedFactory("db", failing)
			.build()
			.startScope();

		const unhandled = await unhandledRejectionsOf(() => {
			scope.get("db");
		});

		expect(unhandled).toEqual([failure]);
	});

	it("stays unhandled for a borrowed singleton", async () => {
		const owner = new ContainerBuilder()
			.registerSingletonFactory("db", failing)
			.build();
		const borrower = new ContainerBuilder()
			.borrowSingletonFrom(owner, "db")
			.build();

		const unhandled = await unhandledRejectionsOf(() => {
			borrower.get("db");
		});

		expect(unhandled).toEqual([failure]);
	});

	it("stays unhandled when an async consumer only keeps the dependency", async () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("db", failing)
			.registerSingletonFactory("repository", ["db"], async (db) => ({ db }))
			.build();

		const unhandled = await unhandledRejectionsOf(async () => {
			await container.get("repository");
		});

		expect(unhandled).toEqual([failure]);
	});
});
