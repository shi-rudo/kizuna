import { describe, expect, it } from "vitest";
import { ContainerBuilder } from "../src";

/** A pool, and a consumer that needs the open pool for its cleanup. */
const createPool = () => {
	const log: string[] = [];
	const pool = {
		dispose: (): void => {
			log.push("pool");
		},
	};
	const consumer = (name: string) => ({
		dispose: (): void => {
			log.push(name);
		},
	});
	return { log, pool, consumer };
};

describe.each([
	"dispose",
	"disposeAsync",
] as const)("cleanup order with a transient that returns a shared object: %s", (method) => {
	it("cleans up a consumer before the singleton that has the object", async () => {
		const { log, pool, consumer } = createPool();
		const root = new ContainerBuilder()
			.registerTransientFactory("db", () => pool)
			.registerSingletonFactory("consumer", ["db"], () => consumer("consumer"))
			.registerSingletonFactory("pool", () => pool)
			.build();
		root.get("pool");
		root.get("consumer");

		await root[method]();

		expect(log).toEqual(["consumer", "pool"]);
	});

	it("cleans up a consumer first when it declares an owner that receives the object later", async () => {
		const { log, pool, consumer } = createPool();
		const root = new ContainerBuilder()
			.registerSingletonFactory("pool", () => pool)
			.registerTransientFactory("db", () => pool)
			.registerSingletonFactory("consumer", ["db", "pool"], () =>
				consumer("consumer"),
			)
			.build();
		root.get("consumer");

		await root[method]();

		expect(log).toEqual(["consumer", "pool"]);
	});

	it("keeps a lookup when a failed creation got the object before its owner", async () => {
		const { log, pool, consumer } = createPool();
		let connections = 0;
		const root = new ContainerBuilder()
			.registerTransientFactory("connection", () =>
				connections++ === 0 ? pool : {},
			)
			.registerScopedFactory("cache", ["connection"], (connection) => {
				if (connection === pool) {
					throw new Error("The first connection fails.");
				}
				return consumer("cache");
			})
			.registerTransientFactory("audit", (container) => {
				container.get("cache");
				return {};
			})
			.registerScopedFactory("job", ["audit"], () => pool)
			.build();
		const scope = root.startScope();
		expect(() => scope.get("cache")).toThrow();
		scope.get("job");

		await scope[method]();

		expect(log).toEqual(["pool", "cache"]);
	});

	it("cleans up a scoped consumer before the scoped service that has the object", async () => {
		const { log, pool, consumer } = createPool();
		const root = new ContainerBuilder()
			.registerScopedFactory("pool", () => pool)
			.registerTransientFactory("db", () => pool)
			.registerScopedFactory("consumer", ["db"], () => consumer("consumer"))
			.build();
		const scope = root.startScope();
		scope.get("pool");
		scope.get("consumer");

		await scope[method]();

		expect(log).toEqual(["consumer", "pool"]);
	});

	it("cleans up a consumer that gets the object through two transients", async () => {
		const { log, pool, consumer } = createPool();
		const root = new ContainerBuilder()
			.registerSingletonFactory("pool", () => pool)
			.registerTransientFactory("db", () => pool)
			.registerTransientFactory("repository", ["db"], (db) => ({ db }))
			.registerSingletonFactory("consumer", ["repository"], () =>
				consumer("consumer"),
			)
			.build();
		root.get("pool");
		root.get("consumer");

		await root[method]();

		expect(log).toEqual(["consumer", "pool"]);
	});

	it("cleans up a consumer of a multi-registration key", async () => {
		const { log, pool, consumer } = createPool();
		const root = new ContainerBuilder()
			.registerSingletonFactory("pool", () => pool)
			.addTransientFactory("dbs", () => pool)
			.registerSingletonFactory("consumer", (container) => {
				container.getAll("dbs");
				return consumer("consumer");
			})
			.build();
		root.get("pool");
		root.get("consumer");

		await root[method]();

		expect(log).toEqual(["consumer", "pool"]);
	});

	it("cleans up every consumer before the owner", async () => {
		const { log, pool, consumer } = createPool();
		const root = new ContainerBuilder()
			.registerSingletonFactory("pool", () => pool)
			.registerTransientFactory("db", () => pool)
			.registerSingletonFactory("first", ["db"], () => consumer("first"))
			.registerSingletonFactory("second", ["db"], () => consumer("second"))
			.build();
		root.get("pool");
		root.get("first");
		root.get("second");

		await root[method]();

		expect(log.at(-1)).toBe("pool");
		expect(log).toHaveLength(3);
	});

	it("cleans up a declared consumer that looks the transient up after its creation", async () => {
		const { log, pool, consumer } = createPool();
		const root = new ContainerBuilder()
			.registerSingletonFactory("pool", () => pool)
			.registerTransientFactory("db", () => pool)
			.registerTransientFactory("unit", (container) => container.get("db"))
			.registerSingletonFactory("consumer", (container) => ({
				...consumer("consumer"),
				use: () => container.get("unit"),
			}))
			.registerSingletonFactory("user", ["unit"], () => consumer("user"))
			.build();
		const { use } = root.get("consumer");
		root.get("pool");
		root.get("user");
		use();

		await root[method]();

		expect(log.indexOf("user")).toBeLessThan(log.indexOf("pool"));
	});

	it("keeps the order of a scope when another scope looked up in the opposite direction", async () => {
		const { log, pool, consumer } = createPool();
		let poolUsesCache = true;
		const root = new ContainerBuilder()
			.registerScopedFactory("pool", (container) => {
				if (poolUsesCache) {
					container.get("cache");
				}
				return pool;
			})
			.registerTransientFactory("db", () => pool)
			.registerScopedFactory("cache", (container) => {
				if (!poolUsesCache) {
					container.get("db");
				}
				return consumer("cache");
			})
			.registerScopedFactory("page", (container) => {
				container.get("cache");
				return {};
			})
			.build();
		const first = root.startScope();
		first.get("pool");
		await first[method]();
		expect(log.splice(0)).toEqual(["pool", "cache"]);

		poolUsesCache = false;
		const second = root.startScope();
		second.get("pool");
		second.get("page");
		await second[method]();

		expect(log).toEqual(["cache", "pool"]);
	});

	it("keeps the declared order when a service returns a value of a transient", async () => {
		const { log, consumer } = createPool();
		const root = new ContainerBuilder()
			.registerTransientFactory("connection", () => consumer("connection"))
			.registerSingletonFactory("owner", ["connection"], (value) => value)
			.registerSingletonFactory("user", ["owner"], () => consumer("user"))
			.build();
		root.get("user");

		await root[method]();

		expect(log).toEqual(["user", "connection"]);
	});
});

it("cleans up a consumer before the async singleton that settles to the object", async () => {
	const { log, pool, consumer } = createPool();
	const root = new ContainerBuilder()
		.registerSingletonFactory("pool", async () => pool)
		.registerTransientFactory("db", () => pool)
		.registerSingletonFactory("consumer", ["db"], () => consumer("consumer"))
		.build();
	root.get("consumer");
	await root.get("pool");

	await root.disposeAsync();

	expect(log).toEqual(["consumer", "pool"]);
});
