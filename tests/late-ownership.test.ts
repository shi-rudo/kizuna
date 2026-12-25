import { describe, expect, it } from "vitest";
import { ContainerBuilder, type DiagnosticEvent, DisposalError } from "../src";
import { garbageCollector } from "./support/garbage-collector";
import { unhandledRejectionsOf } from "./support/unhandled-rejections";

const collectGarbage = garbageCollector();

const wait = (ms = 0) => new Promise<void>((done) => setTimeout(done, ms));

/** A service that logs the start and the end of its async cleanup. */
const logged = (log: string[], id: string, ms = 0) => ({
	id,
	async dispose() {
		log.push(`start ${id}`);
		await wait(ms);
		log.push(`end ${id}`);
	},
});

describe("the owner of a shared value in a multi-registration", () => {
	it("keeps the order of the other members of its key", async () => {
		const log: string[] = [];
		const shared = logged(log, "connection");
		const root = new ContainerBuilder()
			.registerScopedFactory("connection", () => shared)
			.registerScopedFactory("writer", (resolver) => {
				resolver.get("connection");
				return logged(log, "writer");
			})
			.addScopedFactory("plugins", () => shared)
			.addScopedFactory("plugins", (resolver) => {
				resolver.get("writer");
				return logged(log, "plugin");
			})
			.build();
		const scope = root.startScope();
		scope.getAll("plugins");

		await scope.disposeAsync();

		expect(log).toEqual([
			"start plugin",
			"end plugin",
			"start writer",
			"end writer",
			"start connection",
			"end connection",
		]);
	});

	it("cleans a member that uses an alias before the owner", async () => {
		const log: string[] = [];
		const shared = logged(log, "connection");
		const root = new ContainerBuilder()
			.registerScopedFactory("connection", () => shared)
			.addScopedFactory("plugins", () => shared)
			.addScopedFactory("plugins", (resolver) => {
				resolver.get("connection");
				return logged(log, "plugin");
			})
			.build();
		const scope = root.startScope();
		scope.getAll("plugins");

		await scope.disposeAsync();

		expect(log).toEqual([
			"start plugin",
			"end plugin",
			"start connection",
			"end connection",
		]);
	});

	it("cleans an object once that two members return", async () => {
		const log: string[] = [];
		const shared = logged(log, "connection");
		const root = new ContainerBuilder()
			.addScopedFactory("plugins", () => shared)
			.addScopedFactory("plugins", () => shared)
			.build();
		const scope = root.startScope();
		scope.getAll("plugins");

		await scope.disposeAsync();

		expect(log).toEqual(["start connection", "end connection"]);
	});
});

describe("a factory that disposes its own scope", () => {
	it("stays the only owner of its value", async () => {
		const log: string[] = [];
		let shared: ReturnType<typeof logged> | undefined;
		let disposal: Promise<void> | undefined;
		const root = new ContainerBuilder()
			.registerScopedFactory("reader", async () => {
				await wait(1);
				return shared;
			})
			.registerScopedFactory("writer", (resolver) => {
				shared = logged(log, "connection");
				disposal = resolver.disposeAsync();
				return shared;
			})
			.build({ maxAsyncDisposalConcurrency: 1 });
		const scope = root.startScope();
		scope.get("reader").catch(() => {});

		expect(() => scope.get("writer")).toThrow();
		await disposal;

		expect(log).toEqual(["start connection", "end connection"]);
	});
});

describe("an alias that settles after the root released its registrations", () => {
	it.each([
		"dispose",
		"disposeAsync",
	] as const)("keeps the cleanup order of its scope, %s()", async (operation) => {
		const log: string[] = [];
		const gate = Promise.withResolvers<void>();
		const root = new ContainerBuilder()
			.registerScopedFactory("connection", () => ({
				dispose: () => void log.push("connection"),
			}))
			.registerScopedFactory("alias", ["connection"], async (connection) => {
				await gate.promise;
				return connection;
			})
			.registerScopedFactory("repository", (resolver) => {
				resolver.get("connection");
				return { dispose: () => void log.push("repository") };
			})
			.build();
		const scope = root.startScope();
		scope.get("repository");
		const alias = scope.get("alias");
		await root.disposeAsync();
		gate.resolve();
		await alias;

		// dispose() cannot wait for the Promise of the alias and reports that.
		await (async () => scope[operation]())().catch(() => {});

		expect(log).toEqual(["repository", "connection"]);
	});
});

describe("a Promise that rejects during the disposal", () => {
	it("stays visible when an open root owns the Promise of the scope", async () => {
		const failure = new Error("connect failed");
		const pool = Promise.withResolvers<never>();
		const root = new ContainerBuilder()
			.registerSingletonFactory("pool", () => pool.promise)
			.registerScopedFactory("db", ["pool"], (value) => value)
			.build();
		const scope = root.startScope();
		scope.get("db");

		const seen = await unhandledRejectionsOf(async () => {
			const disposal = scope.disposeAsync();
			pool.reject(failure);
			await disposal;
			await wait(5);
		});

		expect(seen).toEqual([failure]);
		await root.disposeAsync();
	});

	it("is reported once when the scope owns both the Promise and its alias", async () => {
		const failure = new Error("connect failed");
		const pool = Promise.withResolvers<never>();
		const root = new ContainerBuilder()
			.registerScopedFactory("pool", () => pool.promise)
			.registerScopedFactory("db", ["pool"], (value) => value)
			.build();
		const scope = root.startScope();
		scope.get("db");

		let error: unknown;
		const seen = await unhandledRejectionsOf(async () => {
			const disposal = scope.disposeAsync().catch((reason: unknown) => {
				error = reason;
			});
			pool.reject(failure);
			await disposal;
			await wait(5);
		});

		expect(seen).toEqual([]);
		expect((error as DisposalError).errors).toEqual([failure]);
	});

	it.each([
		"Singleton",
		"Scoped",
	] as const)("is reported once for an alias of an alias, %s", async (lifetime) => {
		const failure = new Error("connect failed");
		const pool = Promise.withResolvers<never>();
		const root = new ContainerBuilder()
			[`register${lifetime}Factory`]("pool", () => pool.promise)
			[`register${lifetime}Factory`]("db", ["pool"], (value) => value)
			[`register${lifetime}Factory`]("reader", ["db"], (value) => value)
			.build();
		const container = lifetime === "Scoped" ? root.startScope() : root;
		container.get("reader");

		let error: unknown;
		const seen = await unhandledRejectionsOf(async () => {
			const disposal = container.disposeAsync().catch((reason: unknown) => {
				error = reason;
			});
			pool.reject(failure);
			await disposal;
		});

		expect(seen).toEqual([]);
		expect((error as DisposalError).errors).toEqual([failure]);
	});

	it("stays visible after a failed resolution took the first delivery back", async () => {
		const failure = new Error("connect failed");
		const pool = Promise.withResolvers<never>();
		const scope = new ContainerBuilder()
			.registerSingletonFactory("pool", () => pool.promise)
			.registerScopedFactory("db", ["pool"], (value) => value)
			.registerScopedFactory("broken", ["db"], () => {
				throw new Error("broken");
			})
			.registerScopedFactory("reader", ["db"], (value) => value)
			.build()
			.startScope();
		expect(() => scope.get("broken")).toThrow("broken");
		scope.get("reader");

		const seen = await unhandledRejectionsOf(async () => {
			const disposal = scope.disposeAsync();
			pool.reject(failure);
			await disposal;
		});

		expect(seen).toContain(failure);
	});

	it("stays visible when a singleton passes on a borrowed Promise", async () => {
		const failure = new Error("connect failed");
		const pool = Promise.withResolvers<never>();
		const source = new ContainerBuilder()
			.registerSingletonFactory("pool", () => pool.promise)
			.build();
		const root = new ContainerBuilder()
			.borrowSingletonFrom(source, "pool")
			.registerSingletonFactory("db", ["pool"], (value) => value)
			.build();
		root.get("db");

		const seen = await unhandledRejectionsOf(async () => {
			const disposal = root.disposeAsync();
			pool.reject(failure);
			await disposal;
		});

		expect(seen).toContain(failure);
	});

	it("reaches the listener when the cleanup may no longer start", async () => {
		const failure = new Error("connect failed");
		const db = Promise.withResolvers<{ dispose(): void }>();
		const late = Promise.withResolvers<{ dispose(): void }>();
		const events: DiagnosticEvent[] = [];
		let cleaned = 0;
		const root = new ContainerBuilder()
			.registerScopedFactory("slow", () => ({ dispose: () => wait(20) }))
			.registerScopedFactory("plain", () => ({ dispose: () => void cleaned++ }))
			.registerScopedFactory("late", () => late.promise)
			.registerScopedFactory("db", () => db.promise)
			.build({
				maxAsyncDisposalConcurrency: 1,
				diagnostics: { listener: (event) => void events.push(event) },
			});
		const scope = root.startScope();
		scope.get("slow");
		scope.get("plain");
		scope.get("late");
		scope.get("db");

		const seen = await unhandledRejectionsOf(async () => {
			await scope
				.disposeAsync({ signal: AbortSignal.abort("time") })
				.catch(() => {});
			await root.disposeAsync();
			late.resolve({ dispose: () => void cleaned++ });
			db.reject(failure);
			await wait(40);
		});

		expect(seen).toEqual([]);
		expect(cleaned).toBe(0);
		expect(
			events.map((event) =>
				event.code === "UNAWAITED_CLEANUP_FAILED"
					? [event.serviceKey, event.error]
					: event.code,
			),
		).toEqual([["db", failure]]);
	});

	it.each([
		"consumer",
		"slot",
	])("reaches the DisposalError while the cleanup waits for a %s", async (blocker) => {
		const failure = new Error("connect failed");
		const db = Promise.withResolvers<never>();
		const slow = { dispose: () => wait(20) };
		const root = new ContainerBuilder()
			.registerScopedFactory("other", () => slow)
			.registerScopedFactory("db", () => db.promise)
			.registerScopedFactory("repo", (resolver) => {
				resolver.get("db");
				return slow;
			})
			.build({ maxAsyncDisposalConcurrency: 1 });
		const scope = root.startScope();
		if (blocker === "consumer") {
			scope.get("repo");
		} else {
			scope.get("other");
			scope.get("db");
		}

		let error: unknown;
		const seen = await unhandledRejectionsOf(async () => {
			const disposal = scope.disposeAsync().catch((reason: unknown) => {
				error = reason;
			});
			db.reject(failure);
			await disposal;
			await wait(5);
		});

		expect(seen).toEqual([]);
		expect(error).toBeInstanceOf(DisposalError);
		expect((error as DisposalError).errors).toEqual([failure]);
	});
});

describe("a root that caches scoped services", () => {
	it.each([
		"dispose",
		"disposeAsync",
	] as const)("keeps the order of an alias when another scope looks up in the opposite direction, %s()", async (operation) => {
		const log: string[] = [];
		const client = { dispose: () => void log.push("client") };
		let opposite = false;
		const root = new ContainerBuilder()
			.registerScopedFactory("session", (resolver) =>
				opposite ? { repository: resolver.get("repository") } : client,
			)
			.registerSingletonFactory("client", () => client)
			.registerSingletonFactory("repository", ["client"], () => ({
				dispose: () => void log.push("repository"),
			}))
			.build({ rootScopedServices: "allow" });
		root.get("session");
		root.get("repository");
		opposite = true;
		const scope = root.startScope();
		scope.get("session");
		await scope.disposeAsync();

		await root[operation]();

		expect(log).toEqual(["repository", "client"]);
	});
});

describe("a singleton Promise that stays pending", () => {
	it.each([
		["returns it", (_: object, pool: Promise<never>) => pool],
		[
			"awaits it",
			(_: object, pool: Promise<never>) => (async (value) => await value)(pool),
		],
	] as const)("releases the values of an ended scope whose factory %s", async (_, create) => {
		const contexts: WeakRef<object>[] = [];
		const root = new ContainerBuilder()
			.registerSingletonFactory("pool", () => new Promise<never>(() => {}))
			.registerScopedFactory("context", () => {
				const context = {};
				contexts.push(new WeakRef(context));
				return context;
			})
			.registerScopedFactory("db", ["context", "pool"], create)
			.build();
		for (let run = 0; run < 20; run++) {
			const scope = root.startScope();
			scope.get("db");
			try {
				scope.dispose();
			} catch {
				// It cannot wait for a Promise that the scope owns.
			}
		}

		for (let run = 0; run < 5; run++) {
			await wait();
			collectGarbage();
		}

		expect(contexts.filter((context) => context.deref())).toHaveLength(0);
		expect(root.get("pool")).toBeInstanceOf(Promise);
	});

	it("releases the async dependencies and the container of an ended scope", async () => {
		const held: WeakRef<object>[] = [];
		const root = new ContainerBuilder()
			.registerSingletonFactory("config", () => new Promise<object>(() => {}))
			.registerScopedFactory("context", (resolver) => {
				const context = {};
				held.push(new WeakRef(context), new WeakRef(resolver));
				return Promise.resolve(context);
			})
			.registerScopedFactory("db", ["context", "config"], (_, config) =>
				config.then((value) => ({ value })),
			)
			.build();
		// A function of its own, so that the test keeps no scope in a variable.
		const useScope = async () => {
			const scope = root.startScope();
			scope.get("db");
			await wait();
			try {
				scope.dispose();
			} catch {
				// It cannot wait for a Promise that the scope owns.
			}
		};
		for (let run = 0; run < 20; run++) {
			await useScope();
		}

		for (let run = 0; run < 5; run++) {
			await wait();
			collectGarbage();
		}

		// 40 objects, 2 for each scope. The collector of Bun scans the stack
		// conservatively, so it can keep the objects of the last scopes.
		expect(held.filter((value) => value.deref()).length).toBeLessThan(10);
		expect(root.get("config")).toBeInstanceOf(Promise);
	});
});
