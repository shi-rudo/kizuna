import { describe, expect, it, vi } from "vitest";
import {
	BuilderAlreadyBuiltError,
	CaptiveDependencyError,
	ContainerBuilder,
	ContainerDisposedError,
	ContainerValidationError,
	DisposalError,
	InvalidScopeValuesError,
	interfaceToken,
	RegistrationConflictError,
	ScopeRequiredError,
} from "../src/api/index.js";

interface Request {
	readonly url: string;
}

const CurrentRequest = interfaceToken<Request>()("request");
const Tenant = interfaceToken<string | undefined>()("tenant");

class Handler {
	constructor(readonly request: Request) {}
}

const build = () =>
	new ContainerBuilder()
		.declareScopeValue(CurrentRequest)
		.registerScoped("handler", Handler, ["request"])
		.registerTransientFactory("url", (scope) => scope.get("request").url)
		.build();

const captureError = (action: () => unknown): unknown => {
	try {
		action();
	} catch (error) {
		return error;
	}
	throw new Error("The action did not throw");
};

/** A caller without types, for the checks at runtime. */
interface Untyped {
	startScope(options?: unknown): { get(key: string): unknown };
	runInScope(...args: unknown[]): Promise<unknown>;
}
const untyped = (container: unknown) => container as Untyped;

describe("values that a scope receives", () => {
	it("resolves to the value of the scope, directly and as a dependency", () => {
		const request = { url: "/a" };
		const scope = build().startScope({ values: { request } });

		expect(scope.get("request")).toBe(request);
		expect(scope.get(CurrentRequest)).toBe(request);
		expect(scope.get("handler").request).toBe(request);
		expect(scope.get("url")).toBe("/a");
	});

	it("keeps the values of concurrent scopes apart", () => {
		const container = build();
		const first = container.startScope({ values: { request: { url: "/1" } } });
		const second = container.startScope({ values: { request: { url: "/2" } } });

		expect(second.get("url")).toBe("/2");
		expect(first.get("url")).toBe("/1");
	});

	it("reads the values when the scope starts", () => {
		const values = { request: { url: "/before" } };
		const scope = build().startScope({ values });
		values.request = { url: "/after" };

		expect(scope.get("url")).toBe("/before");
	});

	it("gives runInScope() the values before the work", async () => {
		const url = await build().runInScope(
			async (scope) => scope.get("handler").request.url,
			{ values: { request: { url: "/run" } } },
		);

		expect(url).toBe("/run");
	});

	it("accepts undefined and null as given values", () => {
		const container = new ContainerBuilder().declareScopeValue(Tenant).build();

		expect(
			container.startScope({ values: { tenant: undefined } }).get("tenant"),
		).toBeUndefined();
		expect(
			untyped(container)
				.startScope({ values: { tenant: null } })
				.get("tenant"),
		).toBeNull();
	});

	it("needs its own values in a nested scope", () => {
		const scope = build().startScope({ values: { request: { url: "/a" } } });

		expect(() => untyped(scope).startScope()).toThrow(InvalidScopeValuesError);
		expect(
			scope.startScope({ values: { request: { url: "/b" } } }).get("url"),
		).toBe("/b");
	});

	it("reaches a scope that a singleton starts through its resolver", () => {
		const container = new ContainerBuilder()
			.declareScopeValue(CurrentRequest)
			.registerSingletonFactory(
				"jobs",
				(root) => (url: string) =>
					root.startScope({ values: { request: { url } } }).get("request").url,
			)
			.build();

		expect(container.get("jobs")("/job")).toBe("/job");
	});
});

describe("invalid scope values", () => {
	const twoValues = () =>
		untyped(
			new ContainerBuilder()
				.declareScopeValue(CurrentRequest)
				.declareScopeValue(Tenant)
				.build(),
		);

	it("reports every missing value and every unknown key at once", () => {
		const error = captureError(() =>
			twoValues().startScope({ values: { reqest: {}, tenant: "a" } }),
		);

		expect(error).toBeInstanceOf(InvalidScopeValuesError);
		expect(error).toBeInstanceOf(TypeError);
		expect(error).toMatchObject({
			name: "InvalidScopeValuesError",
			code: "INVALID_SCOPE_VALUES",
			missing: ["request"],
			unknown: ["reqest"],
			thenable: [],
			message:
				"Scope values must match the declared keys. Missing: [request]. Not declared: [reqest]. Await first: [].",
		});
	});

	it("cannot be declared after build()", () => {
		const builder = new ContainerBuilder();
		builder.build();

		expect(() => builder.declareScopeValue(CurrentRequest)).toThrow(
			BuilderAlreadyBuiltError,
		);
	});

	it("rejects a Promise and another thenable without starting it", () => {
		const start = vi.fn();
		class Query extends Promise<void> {
			// biome-ignore lint/suspicious/noThenProperty: a lazy query has its own then
			then = start as never;
		}
		const request = new Query(() => {});
		// biome-ignore lint/suspicious/noThenProperty: a lazy query has its own then
		const tenant = { then: start };

		expect(
			captureError(() =>
				twoValues().startScope({ values: { request, tenant } }),
			),
		).toMatchObject({
			missing: [],
			unknown: [],
			thenable: ["request", "tenant"],
		});
		expect(start).not.toHaveBeenCalled();
	});

	it.each([
		undefined,
		{},
		{ values: undefined },
	])("reports the missing values of %j", (options) => {
		expect(captureError(() => twoValues().startScope(options))).toMatchObject({
			missing: ["request", "tenant"],
			unknown: [],
		});
	});

	it.each([
		null,
		"request",
		42,
		["request"],
	])("rejects %j as the values", (values) => {
		const container = untyped(new ContainerBuilder().build());

		expect(() => container.startScope({ values })).toThrow(
			InvalidScopeValuesError,
		);
	});

	it("does not take a value from the prototype", () => {
		const container = untyped(build());

		expect(
			captureError(() =>
				container.startScope({ values: Object.create({ request: {} }) }),
			),
		).toMatchObject({ missing: ["request"] });
	});

	it("rejects the key of a registration as unknown", () => {
		expect(
			captureError(() =>
				untyped(build()).startScope({
					values: { request: { url: "/" }, handler: {} },
				}),
			),
		).toMatchObject({ missing: [], unknown: ["handler"] });
	});

	it("rejects the Promise of runInScope() without running the work", async () => {
		const work = vi.fn();

		await expect(untyped(build()).runInScope(work)).rejects.toThrow(
			InvalidScopeValuesError,
		);
		expect(work).not.toHaveBeenCalled();
	});

	it("starts a scope without options when nothing is declared", async () => {
		const container = new ContainerBuilder().build();

		expect(() => container.startScope()).not.toThrow();
		expect(() => container.startScope({ values: {} })).not.toThrow();
		await expect(container.runInScope(() => 1, {})).resolves.toBe(1);
	});
});

describe("a declared scope value outside a scope", () => {
	it.each([
		"reject",
		"allow",
	] as const)("is not available on the root with rootScopedServices '%s'", (rootScopedServices) => {
		const container = new ContainerBuilder()
			.declareScopeValue(CurrentRequest)
			.registerTransientFactory("url", (scope) => scope.get("request").url)
			.build({ rootScopedServices });

		const error = captureError(() => container.get("url"));

		expect(error).toBeInstanceOf(ScopeRequiredError);
		expect(error).toMatchObject({ path: ["url", "request"] });
	});

	it("is a captive dependency of a singleton", () => {
		const builder = () =>
			new ContainerBuilder()
				.declareScopeValue(CurrentRequest)
				.registerSingleton("handler", Handler, ["request"]);

		expect(captureError(() => builder().build())).toMatchObject({
			constructor: ContainerValidationError,
			issues: [{ code: "CAPTIVE_DEPENDENCY", dependencyKey: "request" }],
		});
		const scope = builder()
			.build({ validation: "deferred" })
			.startScope({ values: { request: { url: "/" } } });
		expect(() => scope.get("handler")).toThrow(CaptiveDependencyError);
	});

	it("shares the key space of the registrations", () => {
		expect(() =>
			new ContainerBuilder()
				.registerSingletonFactory("request", () => 1)
				.declareScopeValue(CurrentRequest as never),
		).toThrow(RegistrationConflictError);
		expect(() =>
			new ContainerBuilder()
				.declareScopeValue(CurrentRequest)
				.addSingletonFactory("request" as never, () => 1),
		).toThrow(RegistrationConflictError);
	});
});

describe("the owner of a scope value", () => {
	const resource = () => ({ dispose: vi.fn(), [Symbol.asyncDispose]: vi.fn() });
	type Resource = ReturnType<typeof resource>;
	interface Lookup {
		get(key: "connection" | "transient" | "scoped" | "async"): unknown;
		getAll(key: "group" | "transientGroup" | "asyncGroup"): unknown[];
	}
	const Connection = interfaceToken<Resource>()("connection");
	const Context = interfaceToken<{ connection: Resource }>()("context");

	const expectNoCleanup = (value: Resource) => {
		expect(value.dispose).not.toHaveBeenCalled();
		expect(value[Symbol.asyncDispose]).not.toHaveBeenCalled();
	};

	it.each([
		"dispose",
		"disposeAsync",
	] as const)("stays the caller with %s()", async (method) => {
		const connection = resource();
		const container = new ContainerBuilder()
			.declareScopeValue(Connection)
			.registerScopedFactory("alias", ["connection"], (value) => value)
			.build();
		const scope = container.startScope({ values: { connection } });
		expect(scope.get("alias")).toBe(connection);

		await scope[method]();
		await container[method]();

		expectNoCleanup(connection);
	});

	it("stays the caller when a factory reaches the value another way", async () => {
		const connection = resource();
		const container = new ContainerBuilder()
			.declareScopeValue(Connection)
			.declareScopeValue(Context)
			.registerScopedFactory("db", ["context"], (context) => context.connection)
			.build();
		const scope = container.startScope({
			values: { connection, context: { connection } },
		});
		expect(scope.get("db")).toBe(connection);

		await scope.disposeAsync();

		expectNoCleanup(connection);
	});

	/** Each way to get the value out of a scope, also under another key. */
	const lookups: [string, (scope: Lookup) => unknown][] = [
		["its key", (scope) => scope.get("connection")],
		["a transient alias", (scope) => scope.get("transient")],
		["a scoped alias", (scope) => scope.get("scoped")],
		["an async scoped alias", (scope) => scope.get("async")],
		["a scoped group", (scope) => scope.getAll("group")[0]],
		["a transient group", (scope) => scope.getAll("transientGroup")[0]],
	];
	const withAliases = () =>
		new ContainerBuilder()
			.declareScopeValue(Connection)
			.registerTransientFactory("transient", ["connection"], (value) => value)
			.registerScopedFactory("scoped", ["connection"], (value) => value)
			.registerScopedFactory("async", ["connection"], async (value) => value)
			.addScopedFactory("group", ["connection"], (value) => value)
			.addTransientFactory("transientGroup", ["connection"], (value) => value);

	/** `db` uses `pool`, lends its value, and returns the Promise of a scope. */
	const lendingLater = (
		connection: Resource,
		gate: Promise<void>,
		disposePool: () => unknown = () => undefined,
	) =>
		new ContainerBuilder()
			.declareScopeValue(Connection)
			.registerSingletonFactory("pool", () => ({ dispose: disposePool }))
			.registerScopedFactory("slow", ["connection"], async (value) => {
				await gate;
				return value;
			})
			.registerSingletonFactory(
				"db",
				(root) => {
					root.get("pool");
					return root.startScope({ values: { connection } }).get("slow");
				},
				"pool",
			);

	it.each(
		lookups,
	)("cleans up a resource once when its factory lends it to a scope that reads it through %s", async (_name, read) => {
		const lent: Resource[] = [];
		const create = () => {
			const connection = resource();
			lent.push(connection);
			return connection;
		};
		const container = withAliases()
			.registerSingletonFactory("sync", (root) => {
				const connection = create();
				void read(root.startScope({ values: { connection } }));
				return connection;
			})
			.registerSingletonFactory("later", async (root) => {
				const connection = create();
				await root.runInScope(read, { values: { connection } });
				return connection;
			})
			.registerTransientFactory("inner", (root) => {
				const connection = create();
				void read(root.startScope({ values: { connection } }));
				return connection;
			})
			.registerSingletonFactory("outer", ["inner"], (inner) => inner)
			.build();
		container.get("sync");
		await container.get("later");
		container.get("outer");

		await container.disposeAsync();

		expect(
			lent.map((value) => value[Symbol.asyncDispose].mock.calls.length),
		).toEqual([1, 1, 1]);
	});

	it.each(
		lookups,
	)("leaves the value to its caller when a singleton reads it from an open scope through %s", async (_name, read) => {
		const connection = resource();
		let open: Lookup | undefined;
		const container = withAliases()
			.registerSingletonFactory("sync", () => read(open as Lookup))
			.registerSingletonFactory("later", async () => read(open as Lookup))
			.build();
		const scope = container.startScope({ values: { connection } });
		open = scope;
		await container.get("sync");
		await container.get("later");

		await scope.disposeAsync();
		await container.disposeAsync();

		expect(connection[Symbol.asyncDispose]).not.toHaveBeenCalled();
	});

	it("leaves a value to its caller when a factory passes it on to another scope", async () => {
		const connection = resource();
		let open: Lookup | undefined;
		const container = withAliases()
			.registerSingletonFactory("db", (root) => {
				const borrowed = (open as Lookup).get("connection") as Resource;
				root.startScope({ values: { connection: borrowed } }).get("connection");
				return borrowed;
			})
			.build();
		const scope = container.startScope({ values: { connection } });
		open = scope;
		container.get("db");

		await scope.disposeAsync();
		await container.disposeAsync();

		expect(connection[Symbol.asyncDispose]).not.toHaveBeenCalled();
	});

	it.each([
		["a value of the caller", "root"],
		["a value of the caller", "scope"],
		["a value of another scope", "root"],
		["a value of another scope", "scope"],
	])("leaves %s to its owner when a factory passes it on and returns the Promise of an async alias, and the %s closes first", async (owner, first) => {
		const connection = resource();
		const isOwned = owner === "a value of another scope";
		let open: Lookup | undefined;
		const container = withAliases()
			.registerScopedFactory("own", () => connection)
			.registerSingletonFactory("db", (root) => {
				const foreign = (open as Lookup).get(
					(isOwned ? "own" : "connection") as never,
				) as Resource;
				return root
					.startScope({ values: { connection: foreign } })
					.get("async");
			})
			.build();
		const scope = container.startScope({
			values: { connection: isOwned ? resource() : connection },
		});
		open = scope as never;
		const db = container.get("db");
		const order = first === "root" ? [container, scope] : [scope, container];
		for (const closing of order) {
			await closing.disposeAsync();
		}
		await db;

		expect(connection[Symbol.asyncDispose]).toHaveBeenCalledTimes(
			isOwned ? 1 : 0,
		);
	});

	it.each([
		["sync", false],
		["async", true],
	])("cleans a value up once when a %s factory lends it and then reads it from its owner", async (_name, isAsync) => {
		const shared = resource();
		let open: { get(key: "own"): unknown } | undefined;
		const lend = (root: { startScope(options: never): unknown }) => {
			root.startScope({ values: { connection: shared } } as never);
			return (open as { get(key: "own"): unknown }).get("own");
		};
		const container = withAliases()
			.registerScopedFactory("own", () =>
				isAsync ? Promise.resolve(shared) : shared,
			)
			.registerSingletonFactory("db", (root) =>
				isAsync ? (async () => lend(root))() : lend(root),
			)
			.build();
		const scope = container.startScope({ values: { connection: resource() } });
		open = scope;
		await container.get("db");

		await scope.disposeAsync();
		await container.disposeAsync();

		expect(shared[Symbol.asyncDispose]).toHaveBeenCalledTimes(1);
	});

	it("leaves a value to its caller when a factory lends it first and then reads it", async () => {
		const connection = resource();
		let open: Lookup | undefined;
		const container = withAliases()
			.registerSingletonFactory("db", (root) => {
				root.startScope({ values: { connection } });
				return (open as Lookup).get("connection");
			})
			.build();
		const scope = container.startScope({ values: { connection } });
		open = scope;
		container.get("db");

		await scope.disposeAsync();
		await container.disposeAsync();

		expect(connection[Symbol.asyncDispose]).not.toHaveBeenCalled();
	});

	it.each([
		["sync", false],
		["async", true],
	])("leaves a value to the %s service that owns it when a factory lends it elsewhere", async (_name, isAsync) => {
		const connection = resource();
		let own: { disposeAsync(): Promise<void> } | undefined;
		const container = withAliases()
			.registerScopedFactory("tx", () =>
				isAsync ? Promise.resolve(connection) : connection,
			)
			.registerScopedFactory("unit", ["tx"], (tx) => ({ tx }))
			.registerSingletonFactory("db", (root) => {
				const ownScope = root.startScope({
					values: { connection: resource() },
				});
				own = ownScope;
				ownScope.get("unit");
				root.startScope({ values: { connection } });
				return ownScope.get("tx");
			})
			.build();
		await container.get("db");

		await container.disposeAsync();
		expectNoCleanup(connection);
		await own?.disposeAsync();

		expect(connection[Symbol.asyncDispose]).toHaveBeenCalledTimes(1);
	});

	it.each([
		["key", (scope: Lookup) => scope.get("async")],
		["group", (scope: Lookup) => scope.getAll("asyncGroup")[0]],
	])("cleans up a lent value when its factory returns the Promise of an async %s", async (_name, read) => {
		const lent: Resource[] = [];
		const lend = (starter: {
			startScope(options: { values: { connection: Resource } }): unknown;
		}) => {
			const connection = resource();
			lent.push(connection);
			return read(starter.startScope({ values: { connection } }) as Lookup);
		};
		const container = withAliases()
			.addScopedFactory("asyncGroup", ["connection"], async (value) => value)
			.registerSingletonFactory("db", (root) => lend(root))
			.registerScopedFactory("scopedDb", (starter) => lend(starter))
			.build();
		const scope = container.startScope({ values: { connection: resource() } });
		await container.get("db");
		await scope.get("scopedDb");

		await scope.disposeAsync();
		await container.disposeAsync();

		expect(
			lent.map((value) => value[Symbol.asyncDispose].mock.calls.length),
		).toEqual([1, 1]);
	});

	it("leaves an async value to the scope that owns it when a factory returns its Promise", async () => {
		const connection = resource();
		let own: { disposeAsync(): Promise<void> } | undefined;
		const container = withAliases()
			.registerScopedFactory("tx", async () => connection)
			.registerSingletonFactory("db", (root) => {
				const ownScope = root.startScope({
					values: { connection: resource() },
				});
				own = ownScope;
				return ownScope.get("tx");
			})
			.build();
		await container.get("db");

		await container.disposeAsync();
		expectNoCleanup(connection);
		await own?.disposeAsync();

		expect(connection[Symbol.asyncDispose]).toHaveBeenCalledTimes(1);
	});

	it("leaves a singleton to its registration when a factory lends it and returns the Promise of an async alias", async () => {
		const connection = resource();
		const container = withAliases()
			.registerSingletonFactory("pool", () => connection)
			.registerSingletonFactory("db", (root) =>
				root
					.startScope({ values: { connection: root.get("pool") } })
					.get("async"),
			)
			.build();
		await container.get("db");

		await container.disposeAsync();

		expect(connection[Symbol.asyncDispose]).toHaveBeenCalledTimes(1);
	});

	it("cleans up a lent value once when another factory returns the same object later", async () => {
		const connection = resource();
		const container = withAliases()
			.registerSingletonFactory("db", (root) =>
				root.startScope({ values: { connection } }).get("async"),
			)
			.registerSingletonFactory("other", () => connection)
			.build();
		await container.get("db");
		container.get("other");

		await container.disposeAsync();

		expect(connection[Symbol.asyncDispose]).toHaveBeenCalledTimes(1);
	});

	it("cleans up a lent value that arrives after dispose() of its owner", async () => {
		const connection = resource();
		const failure = new Error("cleanup failed");
		connection.dispose.mockImplementation(() => {
			throw failure;
		});
		const gate = Promise.withResolvers<void>();
		const events: unknown[] = [];
		const container = new ContainerBuilder()
			.declareScopeValue(Connection)
			.registerScopedFactory("slow", ["connection"], async (value) => {
				await gate.promise;
				return value;
			})
			.registerSingletonFactory("db", (root) =>
				root.startScope({ values: { connection } }).get("slow"),
			)
			.build({
				diagnostics: {
					listener: (event) => {
						if (event.code === "UNAWAITED_CLEANUP_FAILED") {
							events.push(event);
						}
					},
				},
			});
		const db = container.get("db");
		container.dispose();
		expectNoCleanup(connection);

		gate.resolve();
		await db;
		await vi.waitFor(() => expect(events).toHaveLength(1));

		expect(connection.dispose).toHaveBeenCalledTimes(1);
		expect(connection[Symbol.asyncDispose]).not.toHaveBeenCalled();
		expect(events[0]).toMatchObject({
			serviceKey: "db",
			error: failure,
		});
	});

	it("waits in disposeAsync() for a pending lent value and cleans it up before its dependencies", async () => {
		const events: string[] = [];
		const connection = resource();
		connection[Symbol.asyncDispose].mockImplementation(async () => {
			events.push("connection");
		});
		const gate = Promise.withResolvers<void>();
		const container = lendingLater(connection, gate.promise, () =>
			events.push("pool"),
		).build();
		container.get("db");
		const closed = container.disposeAsync().then(() => events.push("closed"));
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(events).toEqual([]);

		gate.resolve();
		await closed;

		expect(events).toEqual(["connection", "pool", "closed"]);
	});

	it("rejects dispose() for a lent value that already arrived, as for each other Promise", async () => {
		const connection = resource();
		const container = lendingLater(connection, Promise.resolve()).build();
		await container.get("db");

		expect(() => container.dispose()).toThrow(DisposalError);
		await vi.waitFor(() => expect(connection.dispose).toHaveBeenCalledTimes(1));
	});

	it("reports a failed cleanup of a lent value that disposeAsync() waited for", async () => {
		const connection = resource();
		const failure = new Error("cleanup failed");
		connection[Symbol.asyncDispose].mockRejectedValue(failure);
		const gate = Promise.withResolvers<void>();
		const container = lendingLater(connection, gate.promise).build();
		container.get("db");
		const closed = container.disposeAsync().catch((error: unknown) => error);
		gate.resolve();

		expect((await closed) as DisposalError).toMatchObject({
			failures: [{ serviceKey: "db", error: failure }],
		});
	});

	it("reports a lent value that is still pending when the signal aborts", async () => {
		const reason = new Error("deadline");
		const container = lendingLater(
			resource(),
			new Promise<void>(() => {}),
		).build();
		container.get("db");

		const error = await container
			.disposeAsync({ signal: AbortSignal.abort(reason) })
			.catch((failure: unknown) => failure);

		expect(error).toBeInstanceOf(DisposalError);
		expect((error as DisposalError).errors).toContain(reason);
	});

	it("leaves the rejection of a lent Promise to the scope while the root waits", async () => {
		const gate = Promise.withResolvers<void>();
		const container = lendingLater(resource(), gate.promise).build();
		const db = container.get("db");
		const observed = expect(db).rejects.toThrow("no connection");
		const closed = container.disposeAsync();
		gate.reject(new Error("no connection"));

		await observed;
		await expect(closed).resolves.toBeUndefined();
	});

	it("cleans up a lent value once, after its consumer, when it arrives during the disposal", async () => {
		const events: string[] = [];
		const connection = resource();
		connection[Symbol.asyncDispose].mockImplementation(async () => {
			events.push("connection");
		});
		const gate = Promise.withResolvers<void>();
		const container = new ContainerBuilder()
			.declareScopeValue(Connection)
			.registerScopedFactory("slow", ["connection"], async (value) => {
				await gate.promise;
				return value;
			})
			.registerSingletonFactory("db", (root) =>
				root.startScope({ values: { connection } }).get("slow"),
			)
			.registerSingletonFactory("consumer", ["db"], (db) => ({
				async [Symbol.asyncDispose]() {
					events.push("consumer starts");
					gate.resolve();
					await db;
					await new Promise((resolve) => setTimeout(resolve, 5));
					events.push("consumer ends");
				},
			}))
			.build();
		container.get("consumer");

		await container.disposeAsync();

		expect(events).toEqual(["consumer starts", "consumer ends", "connection"]);
	});

	it("cleans up a late lent value once when another singleton returns the same Promise", async () => {
		const connection = resource();
		const gate = Promise.withResolvers<void>();
		const container = new ContainerBuilder()
			.declareScopeValue(Connection)
			.registerScopedFactory("slow", ["connection"], async (value) => {
				await gate.promise;
				return value;
			})
			.registerSingletonFactory("db", (root) =>
				root.startScope({ values: { connection } }).get("slow"),
			)
			.registerSingletonFactory("other", ["db"], async (db) => db)
			.build();
		const other = container.get("other");
		const closed = container.disposeAsync();
		gate.resolve();
		await other;
		await closed;
		await new Promise((resolve) => setTimeout(resolve, 5));

		expect(connection[Symbol.asyncDispose]).toHaveBeenCalledTimes(1);
	});

	it("leaves a value to the scope that created it when that scope also received a loan and closes first", async () => {
		const owned = resource();
		const lent = resource();
		const gate = Promise.withResolvers<Resource>();
		let inner: { disposeAsync(): Promise<void> } | undefined;
		const container = new ContainerBuilder()
			.declareScopeValue(Connection)
			.registerScopedFactory("own", () => gate.promise)
			.registerSingletonFactory("db", (root) => {
				const started = root.startScope({ values: { connection: lent } });
				inner = started;
				return started.get("own");
			})
			.build();
		const db = container.get("db");
		const closed = inner?.disposeAsync();
		gate.resolve(owned);
		await closed;
		await db;
		await container.disposeAsync();

		expect(owned[Symbol.asyncDispose]).toHaveBeenCalledTimes(1);
		expectNoCleanup(lent);
	});

	it("does not wait for the Promise of a container that received no loan", async () => {
		const container = new ContainerBuilder()
			.declareScopeValue(Connection)
			.registerSingletonFactory("never", () => new Promise<Resource>(() => {}))
			.registerScopedFactory("alias", (current) => {
				current.startScope({ values: { connection: resource() } });
				return current.get("never");
			})
			.build();
		const scope = container.startScope({ values: { connection: resource() } });
		scope.get("alias");

		await expect(scope.disposeAsync()).resolves.toBeUndefined();
	});

	it("reports asynchronous cleanup in dispose() after a lent Promise rejected", async () => {
		const disposeLater = vi.fn(async () => {});
		let attempts = 0;
		const container = new ContainerBuilder()
			.declareScopeValue(Connection)
			.registerScopedFactory("fails", ["connection"], async () => {
				throw new Error("no connection");
			})
			.registerSingletonFactory("db", (root): unknown =>
				attempts++ === 0
					? root.startScope({ values: { connection: resource() } }).get("fails")
					: { dispose: disposeLater },
			)
			.build();
		await expect(container.get("db")).rejects.toThrow("no connection");
		container.get("db");

		expect(() => container.dispose()).toThrow(DisposalError);
		expect(disposeLater).toHaveBeenCalledTimes(1);
	});

	describe("when a factory returns the pending Promise of an inner scope", () => {
		const Name = interfaceToken<string>()("name");
		const setup = () => {
			const connection = resource();
			const gate = Promise.withResolvers<Resource>();
			let inner: { dispose(): void; disposeAsync(): Promise<void> } | undefined;
			const container = new ContainerBuilder()
				.declareScopeValue(Name)
				.registerScopedFactory("own", () => gate.promise)
				.registerSingletonFactory("db", (root) => {
					const started = root.startScope({ values: { name: "a" } });
					inner = started;
					return started.get("own");
				})
				.build();
			const db = container.get("db");
			return {
				connection,
				gate,
				container,
				db,
				scope: inner as never as Scope,
			};
		};
		interface Scope {
			dispose(): void;
			disposeAsync(): Promise<void>;
		}

		it("leaves the cleanup to the scope that closes first", async () => {
			const { connection, gate, container, db, scope } = setup();
			const closed = scope.disposeAsync();
			gate.resolve(connection);
			await closed;
			await db;
			await container.disposeAsync();

			expect(connection[Symbol.asyncDispose]).toHaveBeenCalledTimes(1);
		});

		it("reports a rejection only once", async () => {
			const { gate, container, db, scope } = setup();
			const closed = Promise.allSettled([
				scope.disposeAsync(),
				container.disposeAsync(),
			]);
			db.catch(() => {});
			gate.reject(new Error("no connection"));

			expect((await closed).map((result) => result.status)).toEqual([
				"rejected",
				"fulfilled",
			]);
		});

		it("does not wait for the Promise or report it when the root closes", async () => {
			const waiting = setup();
			await waiting.container.disposeAsync();

			const { container } = setup();
			expect(() => container.dispose()).not.toThrow();
		});
	});

	it("cleans up a pooled object that a factory received again and then lent", async () => {
		const connection = resource();
		const container = withAliases()
			.registerScopedFactory("pooled", () => connection)
			.registerSingletonFactory("db", (root) => {
				const first = root.startScope({ values: { connection: resource() } });
				first.get("pooled");
				void first.disposeAsync();
				return root.startScope({ values: { connection } }).get("connection");
			})
			.build();
		container.get("db");
		await new Promise((resolve) => setTimeout(resolve, 0));
		connection[Symbol.asyncDispose].mockClear();

		await container.disposeAsync();

		expect(connection[Symbol.asyncDispose]).toHaveBeenCalledTimes(1);
	});

	it("keeps the owner when a transient lends its value and then fails", async () => {
		const connection = resource();
		let leaked: Lookup | undefined;
		const container = withAliases()
			.registerTransientFactory("broken", (root) => {
				leaked = root.startScope({ values: { connection } });
				throw new Error("failed after the loan");
			})
			.registerSingletonFactory("db", (root) => {
				expect(() => root.get("broken")).toThrow();
				return (leaked as Lookup).get("connection");
			})
			.build();
		container.get("db");

		await container.disposeAsync();

		expect(connection[Symbol.asyncDispose]).toHaveBeenCalledTimes(1);
	});

	describe("when a transient fails after it read a value of another scope", () => {
		// The factory of `db` catches the error and uses what the transient left.
		const cleanupsAfter = async (
			fail: (caller: Lookup, root: Lookup & Starter) => () => unknown,
			nested = false,
		) => {
			const connection = resource();
			let caller: Lookup | undefined;
			let left: (() => unknown) | undefined;
			const container = withAliases()
				.registerTransientFactory("broken", (root) => {
					left = fail(caller as Lookup, root as never);
					throw new Error("failed after the lookup");
				})
				.registerTransientFactory("outer", (root) => root.get("broken"))
				.registerSingletonFactory("db", (root) => {
					expect(() => root.get(nested ? "outer" : "broken")).toThrow();
					return (left as () => unknown)();
				})
				.build();
			caller = container.startScope({ values: { connection } });
			await container.get("db");
			await container.disposeAsync();
			return connection[Symbol.asyncDispose].mock.calls.length;
		};
		interface Starter {
			startScope(options: { values: { connection: unknown } }): Lookup;
		}

		it.each([
			false,
			true,
		])("leaves the value to its caller (nested: %s)", async (nested) => {
			const cleanups = await cleanupsAfter((caller) => {
				const value = caller.get("connection");
				return () => value;
			}, nested);

			expect(cleanups).toBe(0);
		});

		it.each([
			"connection",
			"async",
		] as const)("leaves the value to its caller when the transient also lent it, through %s", async (key) => {
			const cleanups = await cleanupsAfter((caller, root) => {
				const connection = caller.get("connection");
				const scope = root.startScope({ values: { connection } });
				return () => scope.get(key);
			});

			expect(cleanups).toBe(0);
		});

		it("leaves the value to its caller when the factory lends it afterwards", async () => {
			const cleanups = await cleanupsAfter((caller, root) => {
				const connection = caller.get("connection");
				return () =>
					root.startScope({ values: { connection } }).get("connection");
			});

			expect(cleanups).toBe(0);
		});
	});

	// A pool hands an object out again after its owner gave it back.
	describe.each([
		["fails", true],
		["succeeds", false],
	])("when a pool reuses an object and a transient %s", (_name, fails) => {
		const pooled = () => {
			const free: unknown[] = [];
			const value = { dispose: vi.fn(() => void free.push(value)) };
			return { free, value, take: () => free.pop() };
		};
		const attempt = (root: { get(key: "attempt"): unknown }) => {
			if (fails) {
				expect(() => root.get("attempt")).toThrow();
			} else {
				root.get("attempt");
			}
		};
		const finish = () => {
			if (fails) {
				throw new Error("failed after the lookup");
			}
			return {};
		};

		it.each([
			"attempt",
			"db",
		] as const)("cleans it up for each owner when %s also lends it", async (lender) => {
			const { value, take } = pooled();
			let owner: { get(key: "pooled"): unknown; dispose(): void } | undefined;
			const lend = (root: unknown) =>
				(root as { startScope(options: unknown): Lookup })
					.startScope({ values: { connection: value } })
					.get("connection");
			const container = new ContainerBuilder()
				.declareScopeValue(Connection)
				.registerScopedFactory("pooled", () => value)
				.registerTransientFactory("attempt", (root) => {
					if (lender === "attempt") {
						lend(root);
					} else {
						owner?.get("pooled");
					}
					return finish();
				})
				.registerSingletonFactory("db", (root) => {
					if (lender === "attempt") {
						owner?.get("pooled");
					}
					attempt(root);
					if (lender === "db") {
						lend(root);
					}
					owner?.dispose();
					return take();
				})
				.build();
			owner = container.startScope({ values: { connection: resource() } });
			expect(container.get("db")).toBe(value);

			await container.disposeAsync();

			expect(value.dispose).toHaveBeenCalledTimes(2);
		});

		it("leaves it to the open scope whose Promise the factory returns", async () => {
			const { free, value, take } = pooled();
			free.push(value);
			const scopes: {
				get(key: "pooled" | "later"): unknown;
				dispose(): void;
				disposeAsync(): Promise<void>;
			}[] = [];
			const container = new ContainerBuilder()
				.registerScopedFactory("pooled", take)
				.registerScopedFactory("later", async () => {
					await null;
					return take();
				})
				.registerTransientFactory("attempt", () => {
					scopes[0]?.get("pooled");
					return finish();
				})
				.registerSingletonFactory("db", async (root) => {
					const later = scopes[1]?.get("later");
					attempt(root);
					scopes[0]?.dispose();
					return later;
				})
				.build();
			scopes.push(container.startScope(), container.startScope());
			expect(await container.get("db")).toBe(value);

			await container.disposeAsync();
			expect(value.dispose).toHaveBeenCalledTimes(1);

			await scopes[1]?.disposeAsync();
			expect(value.dispose).toHaveBeenCalledTimes(2);
		});
	});

	describe("when a factory finds one object in several scopes", () => {
		/** `run` is the factory of `db`. Returns the cleanups after the shutdown. */
		const cleanupsWhen = async (
			run: (scopes: {
				owner: Owner;
				receiver: Lookup;
				take: () => unknown;
			}) => unknown,
		) => {
			const free: unknown[] = [];
			const value = { dispose: vi.fn(() => void free.push(value)) };
			let scopes: Parameters<typeof run>[0] | undefined;
			const container = new ContainerBuilder()
				.declareScopeValue(Connection)
				.declareScopeValue(Tenant)
				.registerScopedFactory("pooled", () => value)
				.registerScopedFactory("later", async () => value)
				.registerSingletonFactory("db", () =>
					run(scopes as Parameters<typeof run>[0]),
				)
				.build();
			const start = (connection: unknown) =>
				container.startScope({
					values: { connection: connection as Resource, tenant: "a" },
				});
			scopes = {
				owner: start(resource()),
				receiver: start(value),
				take: () => free.pop(),
			};
			expect(await container.get("db")).toBe(value);
			await container.disposeAsync();
			return value.dispose.mock.calls.length;
		};
		interface Owner {
			get(key: "pooled" | "later"): unknown;
			dispose(): void;
			disposeAsync(): Promise<void>;
		}

		it("leaves it to the caller that still has it after another scope released it", async () => {
			const cleanups = await cleanupsWhen(({ owner, receiver }) => {
				owner.get("pooled");
				owner.dispose();
				return receiver.get("connection");
			});

			expect(cleanups).toBe(1);
		});

		it.each([
			"the owner",
			"the receiver",
		])("owns it after a pool reused it, when it read %s first", async (first) => {
			const cleanups = await cleanupsWhen(({ owner, receiver, take }) => {
				if (first === "the owner") {
					owner.get("pooled");
					receiver.get("connection");
				} else {
					receiver.get("connection");
					owner.get("pooled");
				}
				owner.dispose();
				return take();
			});

			expect(cleanups).toBe(2);
		});

		// Each scope below has the object, but the scope `owner` cleans it up.
		describe.each([
			["fails", true],
			["succeeds", false],
		])("and a transient that reads one of them %s", (_name, fails) => {
			type Scopes = { owner: Owner; other: Other; value: object };
			type Read = (root: Root, scopes: Scopes) => void;
			interface Other {
				get(key: "foreign" | "foreignLater"): unknown;
			}
			interface Root {
				startScope(options: { values: { connection: Resource } }): {
					get(key: "connection" | "lentLater"): unknown;
				};
			}
			const own: Read = (_root, { owner }) => void owner.get("pooled");
			const lend =
				(key: "connection" | "lentLater"): Read =>
				(root, { value }) =>
					void root
						.startScope({ values: { connection: value as Resource } })
						.get(key);
			const foreign: Read = (_root, { other }) => void other.get("foreign");
			const foreignLater: Read = (_root, { other }) =>
				void other.get("foreignLater");
			const lendAndEnd: Read = (root, scopes) => {
				lend("connection")(root, scopes);
				scopes.owner.dispose();
			};

			it.each<[string, Read, Read]>([
				["the Promise of a scope that received it", own, lend("lentLater")],
				["the Promise of a scope that aliases it", own, foreignLater],
				["a scope that aliases it", own, foreign],
				["the owner, after a scope that aliases it", foreign, own],
				["a scope that received it, and ends the owner", own, lendAndEnd],
			])("owns it after a pool reused it: %s", async (_case, first, inTransient) => {
				const free: unknown[] = [];
				const value = { dispose: vi.fn(() => void free.push(value)) };
				let scopes: Scopes | undefined;
				const container = new ContainerBuilder()
					.declareScopeValue(Connection)
					.registerScopedFactory("pooled", () => value)
					.registerScopedFactory("lentLater", async (scope) => {
						const lent = scope.get("connection");
						await null;
						return lent;
					})
					.registerScopedFactory("foreign", () => scopes?.owner.get("pooled"))
					.registerScopedFactory("foreignLater", async () => {
						const read = scopes?.owner.get("pooled");
						await null;
						return read;
					})
					.registerTransientFactory("attempt", (root) => {
						inTransient(root as unknown as Root, scopes as Scopes);
						if (fails) {
							throw new Error("failed after the lookup");
						}
						return {};
					})
					.registerSingletonFactory("db", async (root) => {
						first(root as unknown as Root, scopes as Scopes);
						try {
							root.get("attempt");
						} catch {}
						await new Promise((resolve) => setTimeout(resolve));
						scopes?.owner.dispose();
						return free.pop();
					})
					.build();
				const start = () =>
					container.startScope({ values: { connection: resource() } });
				scopes = { owner: start(), other: start(), value };
				expect(await container.get("db")).toBe(value);

				await container.disposeAsync();

				expect(value.dispose).toHaveBeenCalledTimes(2);
			});
		});

		it("owns it after a pool reused it, when it came from a Promise", async () => {
			const cleanups = await cleanupsWhen(async ({ owner, take }) => {
				await owner.get("later");
				await owner.disposeAsync();
				return take();
			});

			expect(cleanups).toBe(2);
		});
	});

	it("keeps the owner when it gets the lent value back through another singleton", async () => {
		const values = [resource(), resource()];
		const scopes: Lookup[] = [];
		const lend = (root: { startScope(options: never): unknown }, at: number) =>
			scopes.push(
				root.startScope({
					values: { connection: values[at] },
				} as never) as Lookup,
			);
		const container = withAliases()
			.registerSingletonFactory("reader", () => scopes[0]?.get("connection"))
			.registerSingletonFactory("asyncReader", async () =>
				scopes[1]?.get("connection"),
			)
			.registerSingletonFactory("db", (root) => {
				lend(root, 0);
				return root.get("reader");
			})
			.registerSingletonFactory("asyncDb", async (root) => {
				lend(root, 1);
				return await root.get("asyncReader");
			})
			.build();
		container.get("db");
		await container.get("asyncDb");

		await container.disposeAsync();

		expect(
			values.map((value) => value[Symbol.asyncDispose].mock.calls.length),
		).toEqual([1, 1]);
	});

	it("accepts a primitive that a factory gives to a scope", () => {
		const container = new ContainerBuilder()
			.declareScopeValue(Tenant)
			.registerSingletonFactory("name", (root) =>
				root.startScope({ values: { tenant: "a" } }).get("tenant"),
			)
			.build();

		expect(container.get("name")).toBe("a");
	});

	it("rejects a thenable that a registered class created", () => {
		class Query {
			// biome-ignore lint/suspicious/noThenProperty: a lazy query has its own then
			then() {}
		}
		const container = new ContainerBuilder()
			.registerTransient("query", Query, [])
			.declareScopeValue(Connection)
			.build();

		expect(
			captureError(() =>
				untyped(container).startScope({
					values: { connection: container.get("query") },
				}),
			),
		).toMatchObject({ thenable: ["connection"] });
	});

	it("cannot resolve the value after the disposal of the scope", () => {
		const scope = build().startScope({ values: { request: { url: "/" } } });
		scope.dispose();

		expect(() => scope.get("request")).toThrow(ContainerDisposedError);
	});

	it("can use the value while its scope is cleaned up", async () => {
		const seen: string[] = [];
		const container = new ContainerBuilder()
			.declareScopeValue(CurrentRequest)
			.registerScopedFactory("audit", ["request"], (request) => ({
				dispose: () => {
					seen.push(request.url);
				},
			}))
			.build();

		await container.runInScope((scope) => void scope.get("audit"), {
			values: { request: { url: "/end" } },
		});

		expect(seen).toEqual(["/end"]);
	});
});
