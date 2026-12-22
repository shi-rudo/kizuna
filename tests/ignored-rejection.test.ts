import { describe, expect, it, vi } from "vitest";
import { ContainerBuilder, ContainerDisposedError } from "../src";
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

/** No caller and no factory receives these Promises, so nobody can handle them. */
describe("a rejected Promise of a resolution that failed", () => {
	const broken = () => {
		throw new Error("invalid config");
	};

	it.each([
		["registerSingletonFactory"],
		["registerTransientFactory"],
	] as const)("is not unhandled after %s misses a later argument", async (register) => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("db", failing)
			.registerSingletonFactory("config", broken)
			[register]("service", ["db", "config"], () => ({}))
			.build();

		const unhandled = await unhandledRejectionsOf(() => {
			expect(() => container.get("service")).toThrow("invalid config");
		});

		expect(unhandled).toEqual([]);
	});

	it.each([
		"registerSingletonFactory",
		"registerScopedFactory",
		"registerTransientFactory",
	] as const)("is not unhandled after a dependency closes the scope of %s", async (register) => {
		let close = () => {};
		const scope = new ContainerBuilder()
			.registerTransientFactory("db", failing)
			.registerTransientFactory("closer", () => {
				close();
				return 1;
			})
			[register]("repository", ["db", "closer"], (db) => ({ db }))
			.build({ validation: "deferred" });
		const child = scope.startScope();
		close = () => {
			void child.disposeAsync();
			void scope.disposeAsync();
		};

		const unhandled = await unhandledRejectionsOf(() => {
			expect(() => child.get("repository")).toThrow(ContainerDisposedError);
		});

		expect(unhandled).toEqual([]);
	});

	it("is not unhandled for a cached dependency of a closed scope", async () => {
		let close = () => {};
		const root = new ContainerBuilder()
			.registerSingletonFactory("db", failing)
			.registerTransientFactory("closer", () => {
				close();
				return 1;
			})
			.registerScopedFactory("repository", ["db", "closer"], (db) => ({ db }))
			.build({ validation: "deferred" });
		const child = root.startScope();
		close = () => {
			void child.disposeAsync();
		};

		const unhandled = await unhandledRejectionsOf(() => {
			expect(() => child.get("repository")).toThrow(ContainerDisposedError);
		});

		expect(unhandled).toEqual([]);
		await root.disposeAsync().catch(() => {});
	});

	it("is not unhandled for the services of a multi-registration argument", async () => {
		const container = new ContainerBuilder()
			.addSingletonFactory("sources", failing)
			.registerSingletonFactory("config", broken)
			.registerSingletonFactory("service", ["sources", "config"], () => ({}))
			.build();

		const unhandled = await unhandledRejectionsOf(() => {
			expect(() => container.get("service")).toThrow("invalid config");
		});

		expect(unhandled).toEqual([]);
	});
});

it("stays unhandled when another copy of the package borrows the singleton", async () => {
	vi.resetModules();
	const copy = await import("../src");
	const owner = new ContainerBuilder()
		.registerSingletonFactory("db", failing)
		.build();
	const borrower = new copy.ContainerBuilder()
		.borrowSingletonFrom(owner, "db")
		.build();

	const unhandled = await unhandledRejectionsOf(() => {
		borrower.get("db");
	});

	expect(unhandled).toEqual([failure]);
});
