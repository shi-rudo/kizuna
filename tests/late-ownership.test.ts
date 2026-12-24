import { describe, expect, it } from "vitest";
import { ContainerBuilder, DisposalError } from "../src";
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
});
