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
});

describe("ownership that the alias rule must not take away", () => {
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

	it("cleans up a plain value that a scoped factory returns when a dependency Promise settled to it", async () => {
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
		expect(pool.cleanups).toBe(1);

		// The factory got the value in another way, so it belongs to the
		// scoped service as well: both owners clean it up.
		await container.disposeAsync();
		expect(pool.cleanups).toBe(2);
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
