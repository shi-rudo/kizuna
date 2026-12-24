import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ContainerBuilder, ContainerDisposedError } from "../src";

declare const Bun: { gc(force: boolean): void } | undefined;

/**
 * Returns the gc() function of the runtime. On Node.js without --expose-gc,
 * a new context created after the flag is set has it. Bun ignores the flag
 * and has its own function.
 */
const garbageCollector = (): (() => void) => {
	const exposed = (globalThis as { gc?: () => void }).gc;
	if (typeof exposed === "function") {
		return exposed;
	}
	if (typeof Bun !== "undefined") {
		return () => Bun?.gc(true);
	}
	setFlagsFromString("--expose-gc");
	return runInNewContext("gc") as () => void;
};
const collectGarbage = garbageCollector();

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A pool that hands the same objects out again. */
function createPool() {
	const idle: object[] = [];
	let leased = 0;
	const release = (lease: object) => {
		leased--;
		idle.push(lease);
	};
	const acquire = (): object => {
		leased++;
		const lease = idle.pop() ?? { dispose: () => release(lease) };
		return lease;
	};
	return {
		acquire,
		get leased() {
			return leased;
		},
	};
}

describe("two registrations that return the same object", () => {
	function setup(lifetime: "Singleton" | "Scoped", async: boolean) {
		const log: string[] = [];
		const pool = { dispose: () => void log.push("pool") };
		const getPool = () => (async ? Promise.resolve(pool) : pool) as object;
		const root = new ContainerBuilder()
			[`register${lifetime}Factory`]("read", getPool)
			[`register${lifetime}Factory`]("write", getPool)
			[`register${lifetime}Factory`]("outbox", ["write"], () => ({
				dispose: () => void log.push("outbox"),
			}))
			.build();
		return { log, container: lifetime === "Scoped" ? root.startScope() : root };
	}

	describe.each([
		["Singleton", false],
		["Singleton", true],
		["Scoped", false],
		["Scoped", true],
	] as const)("%s, async factories: %s", (lifetime, async) => {
		it.each([
			["read", "write"],
			["write", "read"],
		] as const)("cleans a consumer of either key first when %s owns it", async (first, second) => {
			const { container, log } = setup(lifetime, async);
			await container.get(first);
			await container.get(second);
			container.get("outbox");
			await tick();

			await container.disposeAsync();

			expect(log).toEqual(["outbox", "pool"]);
		});

		it.runIf(!async)("keeps that order in dispose()", () => {
			const { container, log } = setup(lifetime, async);
			container.get("read");
			container.get("outbox");

			container.dispose();

			expect(log).toEqual(["outbox", "pool"]);
		});
	});

	it("orders each scope by the key that owns the object in it", async () => {
		const log: string[] = [];
		const root = new ContainerBuilder()
			.registerScopedFactory("shared", () => {
				const value: { current?: object } = {};
				return value;
			})
			.registerScopedFactory("read", ["shared"], (shared) => {
				shared.current ??= { dispose: () => void log.push("pool") };
				return shared.current;
			})
			.registerScopedFactory("write", ["shared"], (shared) => {
				shared.current ??= { dispose: () => void log.push("pool") };
				return shared.current;
			})
			.registerScopedFactory("reader", ["read"], () => ({
				dispose: () => void log.push("reader"),
			}))
			.registerScopedFactory("writer", ["write"], () => ({
				dispose: () => void log.push("writer"),
			}))
			.build();

		for (const [owner, consumer] of [
			["read", "writer"],
			["write", "reader"],
			// The plan now knows both directions and keeps only one of them.
			["read", "writer"],
		] as const) {
			for (const operation of ["dispose", "disposeAsync"] as const) {
				log.length = 0;
				const scope = root.startScope();
				scope.get(owner);
				scope.get(consumer);
				await scope[operation]();
				expect(log).toEqual([consumer, "pool"]);
			}
		}
	});
});

it.each([
	"dispose",
	"disposeAsync",
] as const)("orders the scoped values of a root by its own aliases in %s()", async (operation) => {
	const log: string[] = [];
	let shared = { dispose: () => {} };
	const root = new ContainerBuilder()
		.registerScopedFactory("read", () => shared)
		.registerScopedFactory("write", () => shared)
		.registerScopedFactory("writer", ["write"], () => ({
			dispose: () => void log.push("writer"),
		}))
		.build({ rootScopedServices: "allow" });
	const scope = root.startScope();
	scope.get("write");
	scope.get("read");
	scope.dispose();
	shared = { dispose: () => void log.push("pool") };
	root.get("read");
	root.get("writer");

	await root[operation]();

	expect(log).toEqual(["writer", "pool"]);
});

describe("an async alias", () => {
	it.each([
		"Singleton",
		"Scoped",
	] as const)("waits for the slow cleanup of its consumer: %s", async (lifetime) => {
		const log: string[] = [];
		const pool = { dispose: () => void log.push("pool") };
		const root = new ContainerBuilder()
			[`register${lifetime}Factory`]("read", async () => pool)
			[`register${lifetime}Factory`]("write", async () => pool)
			[`register${lifetime}Factory`]("outbox", ["write"], () => ({
				async dispose() {
					await tick();
					log.push("outbox");
				},
			}))
			.build();
		const container = lifetime === "Scoped" ? root.startScope() : root;
		await container.get("read");
		await container.get("write");
		container.get("outbox");

		await container.disposeAsync();

		expect(log).toEqual(["outbox", "pool"]);
	});

	it("keeps the plan of an open scope when it settles after the root is disposed", async () => {
		const log: string[] = [];
		const gate = Promise.withResolvers<void>();
		const pool = { dispose: () => void log.push("pool") };
		const root = new ContainerBuilder()
			.registerScopedFactory("read", () => pool)
			.registerScopedFactory("write", async () => {
				await gate.promise;
				return pool;
			})
			.build();
		const scope = root.startScope();
		scope.get("read");
		const pending = scope.get("write");
		await root.disposeAsync();

		gate.resolve();
		await pending;
		await scope.disposeAsync();

		expect(log).toEqual(["pool"]);
	});
});

describe("an object that a pool hands out again", () => {
	it("belongs to the scope that receives it next", async () => {
		const pool = createPool();
		const root = new ContainerBuilder()
			.registerScopedFactory("order", () => pool.acquire())
			.build();
		for (let request = 0; request < 3; request++) {
			const scope = root.startScope();
			scope.get("order");
			await scope.disposeAsync();
			expect(pool.leased).toBe(0);
		}
	});

	it.each([
		false,
		true,
	])("belongs to a creation that used it through an ended scope, async: %s", async (async) => {
		const pool = createPool();
		const root = new ContainerBuilder()
			.registerScopedFactory("connection", () => pool.acquire())
			.registerSingletonFactory("report", (container) => {
				const scope = container.startScope();
				scope.get("connection");
				scope.dispose();
				return (
					async ? Promise.resolve().then(pool.acquire) : pool.acquire()
				) as object;
			})
			.build();
		await root.get("report");
		expect(pool.leased).toBe(1);

		await root.disposeAsync();

		expect(pool.leased).toBe(0);
	});

	it.each([
		"dispose",
		"disposeAsync",
	] as const)("stays an alias when a pending factory returns its dependency after %s()", async (operation) => {
		let closed = 0;
		const gate = Promise.withResolvers<void>();
		const scope = new ContainerBuilder()
			.registerScopedFactory("db", () => ({ dispose: () => void closed++ }))
			.registerScopedFactory("alias", async (container) => {
				const db = container.get("db");
				await gate.promise;
				return db;
			})
			.build()
			.startScope();
		scope.get("alias").catch(() => {});

		const disposed = (async () => scope[operation]())().catch(() => {});
		gate.resolve();
		await disposed;
		await tick();

		expect(closed).toBe(1);
	});
});

describe.each([
	"dispose",
	"disposeAsync",
] as const)("a shared object is cleaned up once when an alias settles after %s()", (operation) => {
	const wait = () => new Promise((resolve) => setTimeout(resolve, 2));
	const close = async (container: { [operation](): unknown }) => {
		try {
			await container[operation]();
		} catch {
			// dispose() reports that it cannot wait for a pending factory.
		}
		await wait();
		await wait();
	};
	function setup() {
		const calls = { count: 0 };
		return { calls, pool: { dispose: () => void calls.count++ } };
	}

	it.each([
		"Singleton",
		"Scoped",
	] as const)("with two pending factories: %s", async (lifetime) => {
		const { calls, pool } = setup();
		const root = new ContainerBuilder()
			[`register${lifetime}Factory`]("read", async () => pool)
			[`register${lifetime}Factory`]("write", async () => pool)
			.build();
		const container = lifetime === "Scoped" ? root.startScope() : root;
		container.get("read");
		container.get("write");

		await close(container);

		expect(calls.count).toBe(1);
	});

	it.each([
		false,
		true,
	])("with a slow factory, dependency declared: %s", async (declared) => {
		const { calls, pool } = setup();
		const slow = async () => {
			await wait();
			return pool;
		};
		const builder = new ContainerBuilder().registerSingletonFactory(
			"pool",
			() => pool,
		);
		const root = (
			declared
				? builder.registerSingletonFactory("alias", ["pool"], slow)
				: builder.registerSingletonFactory("alias", slow)
		).build();
		root.get("pool");
		root.get("alias");

		await close(root);

		expect(calls.count).toBe(1);
	});

	it("in a scope that outlives the root", async () => {
		const { calls, pool } = setup();
		const gate = Promise.withResolvers<void>();
		const root = new ContainerBuilder()
			.registerSingletonFactory("pool", () => pool)
			.registerScopedFactory("alias", async () => {
				await gate.promise;
				return pool;
			})
			.build();
		root.get("pool");
		const scope = root.startScope();
		const pending = scope.get("alias");
		await close(root);

		gate.resolve();
		await pending;
		await close(scope);

		expect(calls.count).toBe(1);
	});

	it("when a live singleton owns the object by then", async () => {
		const { calls, pool } = setup();
		const gate = Promise.withResolvers<void>();
		const root = new ContainerBuilder()
			.registerScopedFactory("lease", () => pool)
			.registerScopedFactory("late", async () => {
				await gate.promise;
				return pool;
			})
			.registerSingletonFactory("owner", () => pool)
			.build();
		const scope = root.startScope();
		scope.get("lease");
		scope.get("late").catch(() => {});
		const closed = close(scope);
		await tick();
		root.get("owner");
		const before = calls.count;

		gate.resolve();
		await closed;

		expect(calls.count).toBe(before);
		await root.disposeAsync();
		expect(calls.count).toBe(before + 1);
	});
});

describe("a pending singleton Promise", () => {
	it("does not keep the values of ended scopes", async () => {
		const root = new ContainerBuilder()
			.registerSingletonFactory("stop", () => new Promise<void>(() => {}))
			.registerScopedFactory("request", () => ({ body: new Array(100) }))
			.registerScopedFactory(
				"handler",
				["request", "stop"],
				async (request) => ({ request }),
			)
			.build();
		const requests: WeakRef<object>[] = [];
		for (let index = 0; index < 50; index++) {
			const scope = root.startScope();
			await scope.get("handler");
			requests.push(new WeakRef(scope.get("request")));
			await scope.disposeAsync();
		}
		await tick();
		collectGarbage();
		await tick();
		collectGarbage();

		const alive = requests.filter((request) => request.deref()).length;
		expect(alive).toBeLessThan(5);
	});
});

describe("disposal that starts in an unusual way", () => {
	const unhandled: unknown[] = [];
	const record = (reason: unknown) => void unhandled.push(reason);
	beforeEach(() => {
		unhandled.length = 0;
		process.on("unhandledRejection", record);
	});
	afterEach(() => {
		process.off("unhandledRejection", record);
	});

	it("leaves an ignored rejection visible after dispose()", async () => {
		const gate = Promise.withResolvers<object>();
		const root = new ContainerBuilder()
			.registerSingletonFactory("db", () => gate.promise)
			.build();
		void root.get("db");
		expect(() => root.dispose()).toThrow("failed to dispose");

		const failure = new Error("connection refused");
		gate.reject(failure);
		await tick();

		expect(unhandled).toEqual([failure]);
	});

	it.each([
		"dispose",
		"disposeAsync",
	] as const)("reports no rejection that no caller received after %s()", async (operation) => {
		const root = new ContainerBuilder()
			.registerSingletonFactory("db", (container) => {
				void (async () => container[operation]())().catch(() => {});
				return Promise.reject(new Error("too late"));
			})
			.build();
		expect(() => root.get("db")).toThrow();
		await tick();
		await tick();

		expect(unhandled).toEqual([]);
	});

	it("runs the cleanup in a second call when the signal is not valid", async () => {
		let closed = 0;
		const root = new ContainerBuilder()
			.registerSingletonFactory("db", () => ({ dispose: () => void closed++ }))
			.build();
		root.get("db");

		await expect(
			root.disposeAsync({ signal: {} as AbortSignal }),
		).rejects.toThrow(new TypeError("signal must be an AbortSignal"));
		await root.disposeAsync();

		expect(closed).toBe(1);
	});

	it("hands out no borrowed value when the borrower closes during the creation", () => {
		const source = new ContainerBuilder()
			.registerSingletonFactory("pool", () => {
				borrower.dispose();
				return {};
			})
			.build();
		const borrower = new ContainerBuilder()
			.borrowSingletonFrom(source, "pool")
			.build();

		expect(() => borrower.get("pool")).toThrow(ContainerDisposedError);
	});

	it("returns the transient values of a key when the root closes during the creation", () => {
		const root = new ContainerBuilder()
			.addTransientFactory("job", () => ({ id: 1 }))
			.addTransientFactory("job", () => {
				root.dispose();
				return { id: 2 };
			})
			.build();
		const scope = root.startScope();

		expect(scope.getAll("job")).toEqual([{ id: 1 }, { id: 2 }]);
	});
});
