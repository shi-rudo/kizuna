import { describe, expect, it } from "vitest";
import {
	ContainerBuilder,
	ContainerDisposedError,
	DisposalError,
} from "../src";

/** A pool that counts its cleanups. */
const countingPool = () => {
	const pool = {
		cleanups: 0,
		dispose(): void {
			pool.cleanups++;
		},
	};
	return pool;
};

describe.each([
	"dispose",
	"disposeAsync",
] as const)("alias ownership when a factory starts %s", (method) => {
	it("keeps a singleton that the factory looked up before closing its scope", async () => {
		let shutdown: Promise<void> | undefined;
		const root = new ContainerBuilder()
			.registerSingletonFactory("pool", countingPool)
			.registerScopedFactory("alias", (current) => {
				const pool = current.get("pool");
				shutdown = Promise.resolve(current[method]());
				return pool;
			})
			.build();
		const scope = root.startScope();

		expect(() => scope.get("alias")).toThrow(ContainerDisposedError);
		await shutdown;
		const shared = root.get("pool");
		expect(shared.cleanups).toBe(0);
		root.dispose();
		expect(shared.cleanups).toBe(1);
	});

	it("cleans up a group member once when a singleton returns it after closing the root", async () => {
		let shutdown: Promise<void> | undefined;
		let member: ReturnType<typeof countingPool> | undefined;
		let root: { dispose(): void; disposeAsync(): Promise<void> } | undefined;
		const container = new ContainerBuilder()
			.addSingletonFactory("pools", countingPool)
			.registerSingletonFactory("alias", (current) => {
				[member] = current.getAll("pools");
				shutdown = Promise.resolve(root?.[method]());
				return member;
			})
			.build();
		root = container;

		expect(() => container.get("alias")).toThrow(ContainerDisposedError);
		await shutdown;

		expect(member?.cleanups).toBe(1);
	});

	it("keeps an injected async singleton when a late Promise returns its value", async () => {
		let close: () => void;
		let shutdown: Promise<void> | undefined;
		const root = new ContainerBuilder()
			.registerSingletonFactory("pool", async () => countingPool())
			.registerScopedFactory("alias", ["pool"], async (dependency) => {
				close();
				return await dependency;
			})
			.build();
		const scope = root.startScope();
		close = () => {
			shutdown = Promise.resolve(scope[method]());
		};

		expect(() => scope.get("alias")).toThrow(ContainerDisposedError);
		await shutdown;
		const pool = await root.get("pool");
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(pool.cleanups).toBe(0);
		await root.disposeAsync();
		expect(pool.cleanups).toBe(1);
	});
});

it("keeps a singleton when an alias settles after synchronous scope disposal", async () => {
	const ready = Promise.withResolvers<void>();
	const root = new ContainerBuilder()
		.registerSingletonFactory("pool", countingPool)
		.registerScopedFactory("alias", ["pool"], async (dependency) => {
			await ready.promise;
			return dependency;
		})
		.build();
	const scope = root.startScope();
	const pending = scope.get("alias");
	expect(() => scope.dispose()).toThrow(DisposalError);
	ready.resolve();
	const pool = await pending;
	expect(pool.cleanups).toBe(0);
	await root.disposeAsync();
	expect(pool.cleanups).toBe(1);
});

describe("a factory that returns the value of another registration", () => {
	it("leaves a root singleton open when a scope disposes its alias", () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", countingPool)
			.registerScopedFactory("alias", ["pool"], (pool) => pool)
			.build();
		const scope = container.startScope();
		const alias = scope.get("alias");

		scope.dispose();

		expect(alias.cleanups).toBe(0);
		expect(container.get("pool")).toBe(alias);
	});

	it("leaves the cleanup of the value to its owner, once", () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", countingPool)
			.registerScopedFactory("alias", (current) => current.get("pool"))
			.build();
		const scope = container.startScope();
		const alias = scope.get("alias");
		scope.dispose();

		container.dispose();

		expect(alias.cleanups).toBe(1);
	});

	it("leaves a root singleton open when a transient between them returns it", () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", countingPool)
			.registerTransientFactory("lease", (current) => current.get("pool"))
			.registerScopedFactory("alias", (current) => current.get("lease"))
			.build();
		const scope = container.startScope();
		const alias = scope.get("alias");

		scope.dispose();

		expect(alias.cleanups).toBe(0);
		expect(container.get("pool")).toBe(alias);
	});

	it("leaves a root singleton open when a scope disposes its alias with disposeAsync()", async () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", countingPool)
			.registerScopedFactory("alias", ["pool"], (pool) => pool)
			.build();
		const scope = container.startScope();
		const alias = scope.get("alias");

		await scope.disposeAsync();
		await container.disposeAsync();

		expect(alias.cleanups).toBe(1);
	});

	it("cleans up a value once when two singletons return it", () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", countingPool)
			.registerSingletonFactory("alias", ["pool"], (pool) => pool)
			.build();
		const alias = container.get("alias");

		container.dispose();

		expect(alias.cleanups).toBe(1);
	});

	it("leaves a service of a multi-registration key to its owner", () => {
		const container = new ContainerBuilder()
			.addSingletonFactory("pools", countingPool)
			.registerScopedFactory("first", ["pools"], (pools) => pools[0])
			.build();
		const scope = container.startScope();
		const first = scope.get("first");

		scope.dispose();

		expect(first.cleanups).toBe(0);
	});

	it("leaves a root singleton open when an async factory returns it", async () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", countingPool)
			.registerScopedFactory("alias", ["pool"], async (pool) => pool)
			.build();
		const scope = container.startScope();
		const alias = await scope.get("alias");

		await scope.disposeAsync();

		expect(alias.cleanups).toBe(0);
	});
	it("leaves a scoped value of another scope to that scope when a transient returns it", () => {
		const container = new ContainerBuilder()
			.registerScopedFactory("conn", countingPool)
			.registerTransientFactory("lent", () => other.get("conn"))
			.registerScopedFactory("borrowedConn", (current) => current.get("lent"))
			.build();
		const other = container.startScope();
		const scope = container.startScope();
		const conn = scope.get("borrowedConn");

		scope.dispose();
		other.dispose();

		expect(conn.cleanups).toBe(1);
	});

	it("lets a scoped service own a value of another scope that a cached dependency resolved", () => {
		const container = new ContainerBuilder()
			.registerScopedFactory("conn", countingPool)
			.registerScopedFactory("holder", () => ({ conn: other.get("conn") }))
			.registerScopedFactory(
				"borrowedConn",
				(current) => current.get("holder").conn,
			)
			.build();
		const other = container.startScope();
		const scope = container.startScope();
		const conn = scope.get("borrowedConn");

		scope.dispose();
		other.dispose();

		// The value came from another scope through a cached value, so both
		// scopes own it, as the alias rule documents.
		expect(conn.cleanups).toBe(2);
	});

	it("leaves a scoped group member of another scope to that scope", () => {
		const container = new ContainerBuilder()
			.addScopedFactory("conns", countingPool)
			.registerScopedFactory("borrowedConn", () => other.getAll("conns")[0])
			.build();
		const other = container.startScope();
		const scope = container.startScope();
		const conn = scope.get("borrowedConn");

		scope.dispose();
		other.dispose();

		expect(conn.cleanups).toBe(1);
	});
});

describe("ownership that the alias rule must not take away", () => {
	it.each([
		"sync",
		"async",
	] as const)("lets a scope release a pooled object that it once resolved from another scope and later got back (%s)", async (form) => {
		const free: { inUse: boolean; dispose(): void }[] = [];
		const acquire = () => {
			const connection = free.pop() ?? {
				inUse: false,
				dispose(): void {
					connection.inUse = false;
					free.push(connection);
				},
			};
			connection.inUse = true;
			return connection;
		};
		const container = new ContainerBuilder()
			.registerScopedFactory("conn", acquire)
			.registerScopedFactory("mirror", () =>
				form === "sync"
					? other.get("conn")
					: Promise.resolve(other.get("conn")),
			)
			.build();
		const other = container.startScope();
		const scope = container.startScope();
		const mirrored = await scope.get("mirror");
		other.dispose();
		const own = scope.get("conn");

		scope.dispose();

		expect(own).toBe(mirrored);
		expect(own.inUse).toBe(false);
	});

	it("lets each scope release a value that an outside pool hands out again", () => {
		let releases = 0;
		const connection = {
			dispose(): void {
				releases++;
			},
		};
		const container = new ContainerBuilder()
			.registerScopedFactory("conn", () => connection)
			.build();

		const first = container.startScope();
		first.get("conn");
		first.dispose();
		const second = container.startScope();
		second.get("conn");
		second.dispose();

		expect(releases).toBe(2);
	});

	it("leaves a borrowed singleton to its source when a scope returns it", () => {
		const source = new ContainerBuilder()
			.registerSingletonFactory("pool", countingPool)
			.build();
		const container = new ContainerBuilder()
			.borrowSingletonFrom(source, "pool")
			.registerScopedFactory("alias", ["pool"], (pool) => pool)
			.build();
		const scope = container.startScope();
		const alias = scope.get("alias");

		scope.dispose();
		source.dispose();

		expect(alias.cleanups).toBe(1);
	});
});

describe("values that the alias rule leaves to the registration that returns them", () => {
	it("cleans up a transient value that a scoped factory returns", () => {
		const container = new ContainerBuilder()
			.registerTransientFactory("conn", countingPool)
			.registerScopedFactory("db", ["conn"], (conn) => conn)
			.build();
		const scope = container.startScope();
		const db = scope.get("db");

		scope.dispose();

		expect(db.cleanups).toBe(1);
	});

	it("cleans up a transient member of a multi-registration key that a singleton factory returns", () => {
		const container = new ContainerBuilder()
			.addTransientFactory("conns", countingPool)
			.addTransientFactory("conns", countingPool)
			.registerSingletonFactory(
				"db",
				(current) =>
					current.getAll("conns")[0] as ReturnType<typeof countingPool>,
			)
			.build();
		const db = container.get("db");

		container.dispose();

		expect(db.cleanups).toBe(1);
	});

	it("cleans up an element of an array that a singleton returns", () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("list", () => [countingPool()])
			.registerScopedFactory("first", ["list"], (list) => list[0])
			.build();
		const scope = container.startScope();
		const first = scope.get("first");

		scope.dispose();

		expect(first.cleanups).toBe(1);
	});
});

describe("an alias of an async singleton", () => {
	it("leaves the Promise of the singleton to its owner", async () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", async () => countingPool())
			.registerScopedFactory("db", ["pool"], (pool) => pool)
			.build();
		const scope = container.startScope();
		const db = await scope.get("db");

		await scope.disposeAsync();
		await container.disposeAsync();

		expect(db.cleanups).toBe(1);
	});

	it("leaves the settled value of the singleton to its owner", async () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", async () => countingPool())
			.registerScopedFactory("db", ["pool"], async (pool) => pool)
			.build();
		const scope = container.startScope();
		const db = await scope.get("db");

		await scope.disposeAsync();
		await container.disposeAsync();

		expect(db.cleanups).toBe(1);
	});

	it("does not wait for a pending singleton to dispose a scope", async () => {
		const value = countingPool();
		const container = new ContainerBuilder()
			.registerSingletonFactory("slow", () => new Promise<never>(() => {}))
			.registerScopedFactory("x", ["slow"], () => Promise.resolve(value))
			.build();
		const scope = container.startScope();
		await scope.get("x");

		const settled = await Promise.race([
			scope.disposeAsync().then(() => "settled"),
			new Promise((resolve) => setTimeout(() => resolve("pending"), 100)),
		]);

		expect(settled).toBe("settled");
		expect(value.cleanups).toBe(1);
	});
});

it("leaves a fulfilled alias chain with its root after the scope closes", async () => {
	const pending = Promise.withResolvers<ReturnType<typeof countingPool>>();
	let shutdown: Promise<void> | undefined;
	const root = new ContainerBuilder()
		.registerSingletonFactory("pool", () => pending.promise)
		.registerSingletonFactory("db", ["pool"], (value) => value)
		.registerScopedFactory("client", (current) => {
			const db = current.get("db");
			shutdown = current.disposeAsync();
			return db;
		})
		.build();
	const scope = root.startScope();
	expect(() => scope.get("client")).toThrow(ContainerDisposedError);
	await shutdown;
	const pool = countingPool();
	pending.resolve(pool);
	expect(await root.get("db")).toBe(pool);
	expect(pool.cleanups).toBe(0);
	await root.disposeAsync();
	expect(pool.cleanups).toBe(1);
});

it("keeps a delivered alias rejection visible and retries the failed creation", async () => {
	const pending = Promise.withResolvers<never>();
	const failure = new Error("pool unavailable");
	const pool = countingPool();
	let attempts = 0;
	const root = new ContainerBuilder()
		.registerSingletonFactory("pool", () =>
			++attempts === 1 ? pending.promise : Promise.resolve(pool),
		)
		.addSingletonFactory("batch", ["pool"], (value) => value)
		.build();
	const [alias] = root.getAll("batch");
	pending.reject(failure);
	await expect(alias).rejects.toBe(failure);
	await expect(root.getAll("batch")[0]).resolves.toBe(pool);
	await root.disposeAsync();
	expect(pool.cleanups).toBe(1);
});

describe.each([
	"the factory",
	"a then getter of the value",
] as const)("a retry after a rejected alias when %s starts disposeAsync()", (route) => {
	it("cleans up the retried value once and leaves the singleton to its owner", async () => {
		const failure = new Error("pool unavailable");
		const pool = countingPool();
		let attempts = 0;
		let shutdown: Promise<void> | undefined;
		const startShutdown = () => {
			shutdown ??= root.disposeAsync();
		};
		const resource = {
			cleanups: 0,
			dispose(): void {
				resource.cleanups++;
			},
			// biome-ignore lint/suspicious/noThenProperty: inspecting the value starts shutdown
			get then(): undefined {
				if (route === "a then getter of the value") {
					startShutdown();
				}
				return undefined;
			},
		};
		const root = new ContainerBuilder()
			.registerSingletonFactory("pool", () =>
				attempts === 0 ? Promise.reject(failure) : Promise.resolve(pool),
			)
			.registerSingletonFactory("service", ["pool"], (value) => {
				if (attempts++ === 0) {
					return value;
				}
				if (route === "the factory") {
					startShutdown();
				}
				return resource;
			})
			.build();
		await expect(root.get("service")).rejects.toBe(failure);
		await Promise.resolve();

		expect(() => root.get("service")).toThrow(ContainerDisposedError);
		await shutdown;

		expect([resource.cleanups, pool.cleanups]).toEqual([1, 1]);
	});
});

describe("the rejection of a Promise that an alias returns", () => {
	const failedKeys = (disposal: Promise<void>) =>
		disposal.then(
			() => [],
			(error: DisposalError) =>
				error.failures.map((failure) => failure.serviceKey),
		);

	it("is reported once, for its owner, when it rejects after the disposal started", async () => {
		const pending = Promise.withResolvers<never>();
		const root = new ContainerBuilder()
			.registerSingletonFactory("connection", () => pending.promise)
			.registerSingletonFactory("alias", (current) => current.get("connection"))
			.build();
		root.get("alias").catch(() => undefined);
		const disposal = failedKeys(root.disposeAsync());
		await Promise.resolve();

		pending.reject(new Error("connection refused"));

		expect(await disposal).toEqual(["connection"]);
	});

	it("is reported once, for its owner, when the alias has a consumer with a slow cleanup", async () => {
		const pending = Promise.withResolvers<never>();
		const gate = Promise.withResolvers<void>();
		const root = new ContainerBuilder()
			.registerSingletonFactory("connection", () => pending.promise)
			.registerSingletonFactory("alias", (current) => current.get("connection"))
			.registerSingletonFactory("consumer", (current) => {
				current.get("alias").catch(() => undefined);
				return {
					async [Symbol.asyncDispose](): Promise<void> {
						await gate.promise;
					},
				};
			})
			.build();
		root.get("consumer");
		const disposal = failedKeys(root.disposeAsync());
		await Promise.resolve();

		pending.reject(new Error("connection refused"));
		await new Promise((resolve) => setTimeout(resolve, 0));
		gate.resolve();

		expect(await disposal).toEqual(["connection"]);
	});
});

describe("a factory that returns the value of another registration after an await", () => {
	const settings = async () => ({ region: "eu" });

	it.each([
		"dispose",
		"disposeAsync",
	] as const)("leaves a root singleton open when a scope closes with %s()", async (method) => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("settings", settings)
			.registerSingletonFactory("pool", countingPool)
			.registerScopedFactory("tenantPool", async (current) => {
				await current.get("settings");
				return current.get("pool");
			})
			.build();
		const scope = container.startScope();
		const pool = await scope.get("tenantPool");

		await scope[method]();

		expect(pool.cleanups).toBe(0);
		await container.disposeAsync();
		expect(pool.cleanups).toBe(1);
	});

	it("cleans up a value once when a singleton returns another singleton", async () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("settings", settings)
			.registerSingletonFactory("pool", countingPool)
			.registerSingletonFactory("alias", async (current) => {
				await current.get("settings");
				return current.get("pool");
			})
			.build();
		const alias = await container.get("alias");

		await container.disposeAsync();

		expect(alias.cleanups).toBe(1);
	});

	it("cleans up a scoped value once when another scoped service of its scope returns it", async () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("settings", settings)
			.registerScopedFactory("tx", countingPool)
			.registerScopedFactory("unitOfWork", async (current) => {
				await current.get("settings");
				return current.get("tx");
			})
			.build();
		const scope = container.startScope();
		const unitOfWork = await scope.get("unitOfWork");

		await scope.disposeAsync();

		expect(unitOfWork.cleanups).toBe(1);
	});

	it("cleans up the settled value of an async singleton once", async () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("settings", settings)
			.registerSingletonFactory("pool", async () => countingPool())
			.registerScopedFactory("tenantPool", async (current) => {
				await current.get("settings");
				return await current.get("pool");
			})
			.build();
		const scope = container.startScope();
		const pool = await scope.get("tenantPool");

		await scope.disposeAsync();
		await container.disposeAsync();

		expect(pool.cleanups).toBe(1);
	});

	it.each([
		"a scope",
		"a scope after the root resolved it",
	])("leaves the settled value of a borrowed async singleton to its source in %s", async (when) => {
		const source = new ContainerBuilder()
			.registerSingletonFactory("pool", async () => countingPool())
			.build();
		const container = new ContainerBuilder()
			.borrowSingletonFrom(source, "pool")
			.registerSingletonFactory("settings", settings)
			.registerScopedFactory("tenantPool", async (current) => {
				await current.get("settings");
				return await current.get("pool");
			})
			.build();
		if (when !== "a scope") {
			await container.get("pool");
		}
		const scope = container.startScope();
		const pool = await scope.get("tenantPool");

		await scope.disposeAsync();
		await container.disposeAsync();
		expect(pool.cleanups).toBe(0);
		await source.disposeAsync();
		expect(pool.cleanups).toBe(1);
	});

	it("leaves the settled value of a borrowed async singleton to its source when a singleton returns it", async () => {
		const source = new ContainerBuilder()
			.registerSingletonFactory("pool", async () => countingPool())
			.build();
		const container = new ContainerBuilder()
			.borrowSingletonFrom(source, "pool")
			.registerSingletonFactory("settings", settings)
			.registerSingletonFactory("alias", async (current) => {
				await current.get("settings");
				return await current.get("pool");
			})
			.build();
		const pool = await container.get("alias");

		await container.disposeAsync();
		expect(pool.cleanups).toBe(0);
		await source.disposeAsync();
		expect(pool.cleanups).toBe(1);
	});

	it("leaves a borrowed singleton to its source when a scope returns it in the turn it was borrowed", async () => {
		const source = new ContainerBuilder()
			.registerSingletonFactory("pool", countingPool)
			.build();
		let captured: ReturnType<typeof countingPool> | undefined;
		const container = new ContainerBuilder()
			.borrowSingletonFrom(source, "pool")
			.registerScopedFactory("captured", () => captured)
			.build();
		captured = container.get("pool");
		const scope = container.startScope();
		scope.get("captured");

		await scope.disposeAsync();
		expect(captured.cleanups).toBe(0);
		await source.disposeAsync();
		expect(captured.cleanups).toBe(1);
	});

	it("leaves a borrowed singleton whose then getter throws to its source", async () => {
		const pool = countingPool();
		// biome-ignore lint/suspicious/noThenProperty: a throwing then getter makes the value a plain value
		Object.defineProperty(pool, "then", {
			get() {
				throw new Error("then failed");
			},
		});
		const source = new ContainerBuilder()
			.registerSingletonFactory("pool", () => pool)
			.build();
		const container = new ContainerBuilder()
			.borrowSingletonFrom(source, "pool")
			.registerScopedFactory("captured", () => pool)
			.build();
		container.get("pool");
		await new Promise((resolve) => setTimeout(resolve, 0));
		const scope = container.startScope();
		scope.get("captured");

		await scope.disposeAsync();
		expect(pool.cleanups).toBe(0);
		await source.disposeAsync();
		expect(pool.cleanups).toBe(1);
	});
	it("leaves a borrowed singleton to its source after the source retried a rejected creation", async () => {
		let attempts = 0;
		const source = new ContainerBuilder()
			.registerSingletonFactory("pool", async () => {
				if (++attempts === 1) {
					throw new Error("connection refused");
				}
				return countingPool();
			})
			.build();
		const container = new ContainerBuilder()
			.borrowSingletonFrom(source, "pool")
			.registerSingletonFactory("settings", settings)
			.registerScopedFactory("tenantPool", async (current) => {
				await current.get("settings");
				return await current.get("pool");
			})
			.build();
		await expect(container.get("pool")).rejects.toThrow("connection refused");
		const scope = container.startScope();
		const pool = await scope.get("tenantPool");

		await scope.disposeAsync();
		expect(pool.cleanups).toBe(0);
		await source.disposeAsync();
		expect(pool.cleanups).toBe(1);
	});

	it("leaves a borrowed singleton to its source", async () => {
		const source = new ContainerBuilder()
			.registerSingletonFactory("pool", countingPool)
			.build();
		const container = new ContainerBuilder()
			.borrowSingletonFrom(source, "pool")
			.registerSingletonFactory("settings", settings)
			.registerScopedFactory("tenantPool", async (current) => {
				await current.get("settings");
				return current.get("pool");
			})
			.build();
		const scope = container.startScope();
		const pool = await scope.get("tenantPool");

		await scope.disposeAsync();
		await container.disposeAsync();
		expect(pool.cleanups).toBe(0);
		await source.disposeAsync();
		expect(pool.cleanups).toBe(1);
	});

	it.each([
		["a key-array alias", (pool: ReturnType<typeof countingPool>) => pool],
		[
			"an async key-array alias",
			async (pool: ReturnType<typeof countingPool>) => pool,
		],
	] as const)("leaves a root singleton to the root after %s in an earlier scope released it", async (_, alias) => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("settings", settings)
			.registerSingletonFactory("pool", countingPool)
			.registerScopedFactory("db", ["pool"], alias)
			.registerScopedFactory("tenantPool", async (current) => {
				await current.get("settings");
				return current.get("pool");
			})
			.build();
		const first = container.startScope();
		await first.get("db");
		await first.disposeAsync();
		const second = container.startScope();
		const pool = await second.get("tenantPool");

		await second.disposeAsync();

		expect(pool.cleanups).toBe(0);
	});
});

describe("a value that no registration resolved", () => {
	it("is cleaned up once when two singletons of one container return it", async () => {
		const shared = countingPool();
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => shared)
			.registerSingletonFactory("replica", () => shared)
			.build();
		container.get("pool");
		container.get("replica");

		await container.disposeAsync();

		expect(shared.cleanups).toBe(1);
	});

	it("is cleaned up once when two singletons of one container return the same function", async () => {
		let cleanups = 0;
		const handler = Object.assign(() => undefined, {
			dispose(): void {
				cleanups++;
			},
		});
		const container = new ContainerBuilder()
			.registerSingletonFactory("handler", () => handler)
			.registerSingletonFactory("fallback", () => handler)
			.build();
		container.get("handler");
		container.get("fallback");

		await container.disposeAsync();

		expect(cleanups).toBe(1);
	});

	it("is cleaned up by each container that returns it", async () => {
		const shared = countingPool();
		const build = () =>
			new ContainerBuilder()
				.registerSingletonFactory("pool", () => shared)
				.build();
		const first = build();
		const second = build();
		first.get("pool");
		second.get("pool");

		await first.disposeAsync();
		await second.disposeAsync();

		expect(shared.cleanups).toBe(2);
	});

	it("is cleaned up by a singleton after a scope that was never disposed returned it", async () => {
		const shared = countingPool();
		const container = new ContainerBuilder()
			.registerScopedFactory("conn", () => shared)
			.registerSingletonFactory("pool", () => shared)
			.build();
		container.startScope().get("conn");
		container.get("pool");

		await container.disposeAsync();

		expect(shared.cleanups).toBe(1);
	});

	it("lets each scope release a connection that a closing scope handed to it through the pool", async () => {
		let releases = 0;
		const waiting: ((connection: object) => void)[] = [];
		const connection = {
			dispose(): void {
				releases++;
				waiting.shift()?.(connection);
			},
		};
		let handedOut = false;
		const acquire = (): Promise<object> => {
			if (!handedOut) {
				handedOut = true;
				return Promise.resolve(connection);
			}
			return new Promise((resolve) => waiting.push(resolve));
		};
		const container = new ContainerBuilder()
			.registerScopedFactory("conn", acquire)
			.build();
		const first = container.startScope();
		await first.get("conn");
		const second = container.startScope();
		const pending = second.get("conn");

		await first.disposeAsync();
		await pending;
		await second.disposeAsync();

		expect(releases).toBe(2);
	});

	it("leaves a value that a dependency Promise settled to with that dependency", async () => {
		const pool = countingPool();
		const container = new ContainerBuilder()
			.registerSingletonFactory("ready", async () => pool)
			.registerScopedFactory("conn", ["ready"], () => pool)
			.build();
		await container.get("ready");
		const scope = container.startScope();
		scope.get("conn");
		await new Promise((resolve) => setTimeout(resolve, 0));

		scope.dispose();
		expect(pool.cleanups).toBe(0);

		await container.disposeAsync();
		expect(pool.cleanups).toBe(1);
	});

	it("is cleaned up again by a container that returns it after the first owner released it", async () => {
		const shared = countingPool();
		const build = () =>
			new ContainerBuilder()
				.registerSingletonFactory("pool", () => shared)
				.build();
		const first = build();
		first.get("pool");
		await first.disposeAsync();
		const second = build();
		second.get("pool");

		await second.disposeAsync();

		expect(shared.cleanups).toBe(2);
	});

	it("is owned by a later container when the first one closed before its Promise settled", async () => {
		const shared = countingPool();
		const pending = Promise.withResolvers<typeof shared>();
		const first = new ContainerBuilder()
			.registerSingletonFactory("pool", () => pending.promise)
			.build();
		first.get("pool");
		expect(() => first.dispose()).toThrow(DisposalError);
		pending.resolve(shared);
		await new Promise((resolve) => setTimeout(resolve, 0));
		const second = new ContainerBuilder()
			.registerSingletonFactory("pool", () => shared)
			.build();
		second.get("pool");

		await second.disposeAsync();

		expect(shared.cleanups).toBe(2);
	});
});
