import { describe, expect, it } from "vitest";
import { ContainerBuilder, ContainerDisposedError } from "../src";

/** A cleanup hook that records its start and its end and waits for a gate. */
const gatedResource = (name: string, events: string[]) => {
	let finish: () => void = () => undefined;
	const gate = new Promise<void>((resolve) => {
		finish = resolve;
	});
	return {
		finish: () => finish(),
		value: {
			async dispose(): Promise<void> {
				events.push(`${name}:start`);
				await gate;
				events.push(`${name}:end`);
			},
		},
	};
};

/** A value whose cleanup hook records its name. */
const recorded = (name: string, events: string[]) => ({
	dispose(): void {
		events.push(name);
	},
});

const flushMicrotasks = async (): Promise<void> => {
	for (let round = 0; round < 20; round++) {
		await Promise.resolve();
	}
};

describe("disposal order from observed lookups", () => {
	it("disposes a consumer before a dependency that its factory looked up", () => {
		const events: string[] = [];
		let open = true;
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => ({
				dispose(): void {
					open = false;
					events.push("pool");
				},
			}))
			.registerSingletonFactory("outbox", (current) => {
				current.get("pool");
				return {
					dispose(): void {
						events.push(open ? "outbox:flushed" : "outbox:pool-closed");
					},
				};
			})
			.build();

		container.get("outbox");
		container.dispose();

		expect(events).toEqual(["outbox:flushed", "pool"]);
	});

	it("orders a looked-up dependency after a consumer in a later layer", () => {
		const events: string[] = [];
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => recorded("pool", events))
			.registerSingletonFactory("outbox", (current) => {
				current.get("pool");
				return recorded("outbox", events);
			})
			.registerSingletonFactory("app", () => recorded("app", events), "outbox")
			.build();

		container.get("outbox");
		container.get("app");
		container.dispose();

		expect(events).toEqual(["app", "outbox", "pool"]);
	});

	it("records a lookup of a dependency that already exists", () => {
		const events: string[] = [];
		const container = new ContainerBuilder()
			.registerSingletonFactory("outbox", (current) => {
				current.get("pool");
				return recorded("outbox", events);
			})
			.registerSingletonFactory("pool", () => recorded("pool", events))
			.registerSingletonFactory("app", () => recorded("app", events), "outbox")
			.build();

		container.get("pool");
		container.get("outbox");
		container.get("app");
		container.dispose();

		expect(events).toEqual(["app", "outbox", "pool"]);
	});

	it("starts the async cleanup of a looked-up dependency after its consumer settles", async () => {
		const events: string[] = [];
		const pool = gatedResource("pool", events);
		const outbox = gatedResource("outbox", events);
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => pool.value)
			.registerSingletonFactory("outbox", (current) => {
				current.get("pool");
				return outbox.value;
			})
			.build();

		container.get("outbox");
		pool.finish();
		const disposal = container.disposeAsync();
		await flushMicrotasks();

		expect(events).toEqual(["outbox:start"]);

		outbox.finish();
		await disposal;

		expect(events).toEqual([
			"outbox:start",
			"outbox:end",
			"pool:start",
			"pool:end",
		]);
	});

	it("keeps independent consumers with looked-up dependencies in parallel", async () => {
		const events: string[] = [];
		const firstPool = gatedResource("first-pool", events);
		const secondPool = gatedResource("second-pool", events);
		const firstOutbox = gatedResource("first-outbox", events);
		const secondOutbox = gatedResource("second-outbox", events);
		const container = new ContainerBuilder()
			.registerSingletonFactory("firstPool", () => firstPool.value)
			.registerSingletonFactory("secondPool", () => secondPool.value)
			.registerSingletonFactory("firstOutbox", (current) => {
				current.get("firstPool");
				return firstOutbox.value;
			})
			.registerSingletonFactory("secondOutbox", (current) => {
				current.get("secondPool");
				return secondOutbox.value;
			})
			.build();

		container.get("firstOutbox");
		container.get("secondOutbox");
		firstPool.finish();
		const disposal = container.disposeAsync();
		await flushMicrotasks();

		expect(events).toEqual(["first-outbox:start", "second-outbox:start"]);

		firstOutbox.finish();
		await flushMicrotasks();

		expect(events).toEqual([
			"first-outbox:start",
			"second-outbox:start",
			"first-outbox:end",
			"first-pool:start",
			"first-pool:end",
		]);

		secondOutbox.finish();
		secondPool.finish();
		await disposal;
	});

	it("records a lookup that a transient service makes for the value being created", async () => {
		const events: string[] = [];
		const pool = gatedResource("pool", events);
		const outbox = gatedResource("outbox", events);
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => pool.value)
			.registerTransientFactory("writer", (current) => ({
				pool: current.get("pool"),
			}))
			.registerSingletonFactory("outbox", (current) => {
				current.get("writer");
				return outbox.value;
			})
			.build();

		container.get("outbox");
		pool.finish();
		const disposal = container.disposeAsync();
		await flushMicrotasks();

		expect(events).toEqual(["outbox:start"]);

		outbox.finish();
		await disposal;
		expect(events.indexOf("pool:start")).toBeGreaterThan(
			events.indexOf("outbox:end"),
		);
	});

	it("orders the scoped services of a scope by their observed lookups", async () => {
		const events: string[] = [];
		const connection = gatedResource("connection", events);
		const transaction = gatedResource("transaction", events);
		const root = new ContainerBuilder()
			.registerScopedFactory("connection", () => connection.value)
			.registerScopedFactory("transaction", (current) => {
				current.get("connection");
				return transaction.value;
			})
			.build();
		const scope = root.startScope();

		scope.get("transaction");
		connection.finish();
		const disposal = scope.disposeAsync();
		await flushMicrotasks();

		expect(events).toEqual(["transaction:start"]);

		transaction.finish();
		await disposal;
		expect(events).toEqual([
			"transaction:start",
			"transaction:end",
			"connection:start",
			"connection:end",
		]);
	});

	it("orders a scoped value of the root before a singleton that it looked up", async () => {
		const events: string[] = [];
		const pool = gatedResource("pool", events);
		const request = gatedResource("request", events);
		const root = new ContainerBuilder()
			.registerSingletonFactory("pool", () => pool.value)
			.registerScopedFactory("request", (current) => {
				current.get("pool");
				return request.value;
			})
			.build({ rootScopedServices: "allow" });

		root.get("request");
		pool.finish();
		const disposal = root.disposeAsync();
		await flushMicrotasks();

		expect(events).toEqual(["request:start"]);

		request.finish();
		await disposal;
		expect(events.indexOf("pool:start")).toBeGreaterThan(
			events.indexOf("request:end"),
		);
	});

	it("does not dispose a singleton when a scope disposes a scoped value that looked it up", () => {
		const events: string[] = [];
		const root = new ContainerBuilder()
			.registerSingletonFactory("pool", () => recorded("pool", events))
			.registerScopedFactory("request", (current) => {
				current.get("pool");
				return recorded("request", events);
			})
			.build();
		const scope = root.startScope();

		scope.get("request");
		scope.dispose();
		expect(events).toEqual(["request"]);

		root.dispose();
		expect(events).toEqual(["request", "pool"]);
	});

	it("does not wait forever for a lookup against a declared dependency", async () => {
		const events: string[] = [];
		const container = new ContainerBuilder()
			.registerSingletonFactory(
				"first",
				() => ({
					async dispose(): Promise<void> {
						events.push("first");
					},
				}),
				"second",
			)
			.registerSingletonFactory("second", (current) => {
				current.get("first");
				return {
					async dispose(): Promise<void> {
						events.push("second");
					},
				};
			})
			.build({ validation: "deferred" });

		container.get("second");
		await container.disposeAsync();

		expect(events.sort()).toEqual(["first", "second"]);
	});

	it("cleans each scope by its own lookups when two scopes look up in opposite directions", () => {
		const events: string[] = [];
		let aLooksUpB = true;
		const root = new ContainerBuilder()
			.registerScopedFactory("a", (current) => {
				if (aLooksUpB) {
					current.get("b");
				}
				return {
					dispose(): void {
						events.push("a");
					},
				};
			})
			.registerScopedFactory("b", (current) => {
				if (!aLooksUpB) {
					current.get("a");
				}
				return {
					dispose(): void {
						events.push("b");
					},
				};
			})
			.build();
		const first = root.startScope();
		first.get("a");
		aLooksUpB = false;
		const second = root.startScope();
		second.get("b");

		first.dispose();
		second.dispose();

		// In the second scope, b looked up a, so b goes first there.
		expect(events).toEqual(["a", "b", "b", "a"]);
	});

	it("adds the own lookups of a scope in registration order, so a declared edge decides as in the shared plan", () => {
		const events: string[] = [];
		const root = new ContainerBuilder()
			.registerScopedFactory("k4", (current) => {
				current.get("t");
				return recorded("k4", events);
			})
			.registerScopedFactory("k6", (current) => {
				current.get("k4");
				return recorded("k6", events);
			})
			.registerTransientFactory("t", () => ({}), "k6" as never)
			.build({ validation: "deferred" });
		const scope = root.startScope();
		scope.get("k6");

		scope.dispose();

		expect(events).toEqual(["k4", "k6"]);
	});

	it("does not count the lookups of a transient in a scope as lookups of the scope", () => {
		const events: string[] = [];
		let later = false;
		const root = new ContainerBuilder()
			.registerScopedFactory("A", (current) => {
				current.get("T");
				current.get("D");
				return recorded("A", events);
			})
			.registerScopedFactory("B", (current) => {
				if (!later) {
					current.get("T");
				}
				return recorded("B", events);
			})
			.registerScopedFactory("D", () => recorded("D", events))
			.registerTransientFactory(
				"T",
				(current) => {
					if (later) {
						current.get("B");
					}
					return {};
				},
				"D" as never,
			)
			.build({ validation: "deferred" });
		const first = root.startScope();
		first.get("B");
		first.dispose();
		events.push("|");
		later = true;
		const second = root.startScope();
		second.get("A");

		second.dispose();

		expect(events).toEqual(["B", "|", "A", "B", "D"]);
	});

	it("keeps the lookups of a creation that still runs when a creation inside it disposes the scope", async () => {
		const events: string[] = [];
		let later = false;
		let pending: Promise<unknown> | undefined;
		const root = new ContainerBuilder()
			.registerScopedFactory("a", (current) => {
				if (!later) {
					current.get("b");
				}
				return recorded("a", events);
			})
			.registerScopedFactory("b", (current) => {
				if (later) {
					current.get("a");
					try {
						current.get("closer");
					} catch {
						// The scope closed during this lookup; b still returns.
					}
				}
				return recorded("b", events);
			})
			.registerScopedFactory("closer", (current) => {
				pending = current.disposeAsync().catch(() => undefined);
				return {};
			})
			.build({ validation: "deferred" });
		const first = root.startScope();
		first.get("a");
		first.dispose();
		events.push("|");
		later = true;
		const second = root.startScope();

		try {
			second.get("b");
		} catch {
			// The scope closed during the creation.
		}
		await pending;
		await new Promise((resolve) => setTimeout(resolve, 0));

		// In the second scope, b looked up a, so b goes first there.
		expect(events).toEqual(["a", "b", "|", "b", "a"]);
	});

	it("does not count the lookups of a transient that runs when the scope disposes", async () => {
		const events: string[] = [];
		let later = false;
		let pending: Promise<void> | undefined;
		let second: { disposeAsync(): Promise<void> } | undefined;
		const root = new ContainerBuilder()
			.registerTransientFactory("T", (current) => {
				if (later) {
					current.get("B");
					current.get("E");
					pending = second?.disposeAsync();
				}
				return {};
			})
			.registerScopedFactory("E", () => recorded("E", events))
			.registerScopedFactory("A", (current) => {
				if (later) {
					current.get("T");
				}
				return recorded("A", events);
			})
			.registerScopedFactory("B", (current) => {
				if (!later) {
					current.get("T");
				}
				return recorded("B", events);
			})
			.registerScopedFactory("F", (current) => {
				if (!later) {
					current.get("G");
				}
				return recorded("F", events);
			})
			.registerScopedFactory("G", (current) => {
				if (later) {
					current.get("F");
				}
				return recorded("G", events);
			})
			.build({ validation: "deferred" });
		const first = root.startScope();
		first.get("B");
		first.get("F");
		await first.disposeAsync();
		events.push("|");
		later = true;
		const scope = root.startScope();
		second = scope;
		scope.get("G");

		try {
			scope.get("A");
		} catch {
			// The scope closed during the creation.
		}
		await pending;
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(events).toEqual(["B", "F", "G", "|", "G", "A", "F", "B", "E"]);
	});

	it("does not count the keys of a creation above the running one, whose edge the plan dropped", async () => {
		const events: string[] = [];
		let later = false;
		let pending: Promise<void> | undefined;
		let second: { disposeAsync(): Promise<void> } | undefined;
		const root = new ContainerBuilder()
			.registerScopedFactory("X", () => recorded("X", events), "B" as never)
			.registerScopedFactory("A", (current) => {
				if (later) {
					current.get("B");
				}
				return recorded("A", events);
			})
			.registerScopedFactory("B", (current) => {
				if (later) {
					current.get("X");
					pending = second?.disposeAsync();
				}
				return recorded("B", events);
			})
			.registerScopedFactory("F", (current) => {
				if (!later) {
					current.get("G");
				}
				return recorded("F", events);
			})
			.registerScopedFactory("G", (current) => {
				if (later) {
					current.get("F");
				}
				return recorded("G", events);
			})
			.build({ validation: "deferred" });
		const first = root.startScope();
		first.get("F");
		await first.disposeAsync();
		events.push("|");
		later = true;
		const scope = root.startScope();
		second = scope;
		scope.get("G");
		scope.get("X");

		try {
			scope.get("A");
		} catch {
			// The scope closed during the creation.
		}
		await pending;
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(events).toEqual(["F", "G", "|", "X", "G", "B", "F"]);
	});

	it("keeps the lookups that a running transient passed on when the scope disposes during the creation", async () => {
		const events: string[] = [];
		let later = false;
		let pending: Promise<void> | undefined;
		let second: { disposeAsync(): Promise<void> } | undefined;
		const root = new ContainerBuilder()
			.registerScopedFactory("B", (current) => {
				if (!later) {
					current.get("A");
				}
				return recorded("B", events);
			})
			.registerScopedFactory("A", (current) => {
				if (later) {
					current.get("T");
				}
				return recorded("A", events);
			})
			.registerTransientFactory("T", (current) => {
				if (later) {
					current.get("B");
					pending = second?.disposeAsync();
				}
				return {};
			})
			.build();
		const first = root.startScope();
		first.get("B");
		await first.disposeAsync();
		events.push("|");
		later = true;
		const scope = root.startScope();
		second = scope;

		try {
			scope.get("A");
		} catch {
			// The scope closed during the creation.
		}
		await pending;
		await new Promise((resolve) => setTimeout(resolve, 0));

		// In the second scope, A looked up B through T, so A goes first there.
		expect(events).toEqual(["B", "A", "|", "A", "B"]);
	});

	it("does not take the running lookups of the same registration in another scope", () => {
		const events: string[] = [];
		let fails = true;
		let first: { dispose(): void } | undefined;
		const root = new ContainerBuilder()
			.registerScopedFactory("A", () => recorded("A", events), "k" as never)
			.registerScopedFactory("k", (current) => {
				if (fails) {
					throw new Error("not ready");
				}
				current.get("B");
				first?.dispose();
				return recorded("k", events);
			})
			.registerScopedFactory("B", (current) => {
				current.get("A");
				return recorded("B", events);
			})
			.build({ validation: "deferred" });
		const scope = root.startScope();
		first = scope;
		scope.get("B");
		expect(() => scope.get("k")).toThrow();
		fails = false;

		root.startScope().get("k");

		// In the first scope, B looked up A; the k of the other scope does not count.
		expect(events).toEqual(["B", "A"]);
	});

	// A sync dispose() cleans up a before the late value of b exists, with or
	// without another scope, so only disposeAsync() can keep the order.
	it.each([
		"disposeAsync",
	] as const)("keeps the lookups of a creation that still runs when its scope calls %s()", async (method) => {
		const events: string[] = [];
		let later = false;
		let pending: Promise<unknown> | undefined;
		const root = new ContainerBuilder()
			.registerScopedFactory("a", (current) => {
				if (!later) {
					current.get("b");
				}
				return recorded("a", events);
			})
			.registerScopedFactory("b", (current) => {
				if (later) {
					current.get("a");
					const result = (current as unknown as Record<string, () => unknown>)[
						method
					]();
					pending = Promise.resolve(result).catch(() => undefined);
				}
				return recorded("b", events);
			})
			.build();
		const first = root.startScope();
		first.get("a");
		first.dispose();
		events.push("|");
		later = true;
		const second = root.startScope();

		try {
			second.get("b");
		} catch {
			// The scope closed during the creation.
		}
		await pending;
		await new Promise((resolve) => setTimeout(resolve, 0));

		// In the second scope, b looked up a, so b goes first there.
		expect(events).toEqual(["a", "b", "|", "b", "a"]);
	});

	it.each([
		["dispose()", (scope: { dispose(): void }) => scope.dispose()],
		[
			"disposeAsync()",
			(scope: { disposeAsync(): Promise<void> }) => scope.disposeAsync(),
		],
	] as const)("keeps the order of its own lookups in every later scope with %s", async (_, dispose) => {
		const events: string[] = [];
		let uowLooksUpAudit = true;
		const root = new ContainerBuilder()
			.registerScopedFactory("uow", (current) => {
				if (uowLooksUpAudit) {
					current.get("auditLog");
				}
				return recorded("uow", events);
			})
			.registerScopedFactory("auditLog", (current) => {
				if (!uowLooksUpAudit) {
					current.get("uow");
				}
				return recorded("auditLog", events);
			})
			.build();
		const first = root.startScope();
		first.get("uow");
		await dispose(first as never);
		uowLooksUpAudit = false;
		const later = [root.startScope(), root.startScope()];
		for (const scope of later) {
			scope.get("auditLog");
		}

		for (const scope of later) {
			await dispose(scope as never);
		}

		expect(events).toEqual([
			"uow",
			"auditLog",
			"auditLog",
			"uow",
			"auditLog",
			"uow",
		]);
	});

	it("cleans each scope by its own lookups when two scopes look up in opposite directions, also above a declared cycle", () => {
		const events: string[] = [];
		let aLooksUpB = true;
		const root = new ContainerBuilder()
			.registerScopedFactory("a", (current) => {
				if (aLooksUpB) {
					current.get("b");
				}
				return recorded("a", events);
			})
			.registerScopedFactory(
				"b",
				(current) => {
					if (!aLooksUpB) {
						current.get("a");
					}
					return recorded("b", events);
				},
				"c" as never,
			)
			.registerScopedFactory("c", () => recorded("c", events), "d" as never)
			.registerScopedFactory("d", () => recorded("d", events), "c")
			.build({ validation: "deferred" });
		const first = root.startScope();
		first.get("a");
		aLooksUpB = false;
		const second = root.startScope();
		second.get("b");

		first.dispose();
		second.dispose();

		// In the second scope, b looked up a, so b goes first there.
		expect(events).toEqual(["a", "b", "b", "a"]);
	});

	it("cleans each scope by its own lookups when the lookups of several scopes and a declared cycle close one group", () => {
		const events: string[] = [];
		let aLooksUpB = true;
		const root = new ContainerBuilder()
			.registerScopedFactory("a", (current) => {
				if (aLooksUpB) {
					current.get("b");
				}
				return recorded("a", events);
			})
			.registerScopedFactory(
				"b",
				(current) => {
					if (!aLooksUpB) {
						current.get("a");
					}
					return recorded("b", events);
				},
				"c" as never,
			)
			.registerScopedFactory("c", () => recorded("c", events), "d" as never)
			.registerScopedFactory(
				"d",
				(current) => {
					current.get("a");
					return recorded("d", events);
				},
				"c",
			)
			.build({ validation: "deferred" });
		const first = root.startScope();
		first.get("a");
		aLooksUpB = false;
		const second = root.startScope();
		second.get("b");
		const third = root.startScope();
		third.get("d");

		first.dispose();
		second.dispose();
		third.dispose();

		// a before b stays. The lookups of b and d would close a cycle with it.
		// Each scope follows its own lookups: b looked up a, and d looked up a.
		expect(events).toEqual(["a", "b", "b", "a", "d", "a"]);
	});

	it("records the lookups of a value created after the plan was used", () => {
		const events: string[] = [];
		const root = new ContainerBuilder()
			.registerScopedFactory("connection", () => recorded("connection", events))
			.registerScopedFactory("transaction", (current) => {
				current.get("connection");
				return recorded("transaction", events);
			})
			.registerScopedFactory(
				"handler",
				() => recorded("handler", events),
				"transaction",
			)
			.build();

		const first = root.startScope();
		first.get("connection");
		first.dispose();
		events.length = 0;

		const second = root.startScope();
		second.get("transaction");
		second.get("handler");
		second.dispose();

		expect(events).toEqual(["handler", "transaction", "connection"]);
	});

	it("forgets the creation of a value whose factory throws", () => {
		const events: string[] = [];
		let attempts = 0;
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => recorded("pool", events))
			.registerSingletonFactory("flaky", () => {
				attempts++;
				if (attempts === 1) {
					throw new Error("not ready");
				}
				return recorded("flaky", events);
			})
			.build();

		expect(() => container.get("flaky")).toThrow();
		container.get("flaky");
		container.get("pool");
		container.dispose();

		expect(events).toEqual(["pool", "flaky"]);
	});

	it("does not observe a lookup that a singleton makes after its creation", () => {
		const events: string[] = [];
		const container = new ContainerBuilder()
			.registerSingletonFactory("reader", (current) => ({
				read: () => current.get("pool" as never),
				dispose(): void {
					events.push("reader");
				},
			}))
			.registerSingletonFactory("pool", () => recorded("pool", events))
			.registerSingletonFactory("app", () => recorded("app", events), "reader")
			.build();

		const reader = container.get("reader");
		container.get("pool");
		reader.read();
		container.get("app");
		container.dispose();

		// The later lookup adds no edge, so "pool" shares the first layer with "app".
		expect(events).toEqual(["app", "pool", "reader"]);
	});

	it("orders a consumer before a looked-up dependency that sits on top of a circular group", async () => {
		const events: string[] = [];
		const entry = gatedResource("entry", events);
		const consumer = gatedResource("consumer", events);
		const container = new ContainerBuilder()
			.registerSingletonFactory("first", () => ({}), "second" as never)
			.registerSingletonFactory("second", () => ({}), "first")
			.registerSingletonFactory("entry", () => entry.value, "first")
			.registerSingletonFactory("consumer", (current) => {
				current.get("entry");
				return consumer.value;
			})
			.build({ validation: "deferred" });
		container.get("consumer");
		entry.finish();

		const disposal = container.disposeAsync();
		await flushMicrotasks();
		expect(events).toEqual(["consumer:start"]);

		consumer.finish();
		await disposal;
		expect(events).toEqual([
			"consumer:start",
			"consumer:end",
			"entry:start",
			"entry:end",
		]);
	});

	it("waits for a consumer before the cleanup of a multi-registration key that its factory looked up", async () => {
		const events: string[] = [];
		const consumer = gatedResource("consumer", events);
		const container = new ContainerBuilder()
			.registerSingletonFactory("consumer", (current) => {
				current.getAll("plugins");
				return consumer.value;
			})
			.addSingletonFactory("plugins", () => recorded("first", events))
			.addSingletonFactory("plugins", () => recorded("second", events))
			.build();
		container.get("consumer");

		const disposal = container.disposeAsync();
		await flushMicrotasks();
		consumer.finish();
		await disposal;

		expect(events.slice(0, 2)).toEqual(["consumer:start", "consumer:end"]);
		expect(events.slice(2).sort()).toEqual(["first", "second"]);
	});
});

describe("a lookup that fails during a creation", () => {
	it("adds no edge, so a declared order stays intact", async () => {
		const events: string[] = [];
		const session = gatedResource("session", events);
		const container = new ContainerBuilder()
			.registerSingletonFactory("store", (current) => {
				try {
					current.get("session");
				} catch {
					// An optional lookup: a singleton cannot hold a scoped service.
				}
				return {
					async dispose(): Promise<void> {
						events.push("store:start");
					},
				};
			})
			.registerScopedFactory("session", ["store"], () => session.value)
			.build({ rootScopedServices: "allow", validation: "deferred" });
		container.get("session");

		const disposal = container.disposeAsync();
		await flushMicrotasks();
		const startedBeforeSessionEnded = [...events];
		session.finish();
		await disposal;

		expect(startedBeforeSessionEnded).toEqual(["session:start"]);
	});
});

describe("lookups of a step that fails", () => {
	it("adds no edge for a lookup of a transient service that throws", async () => {
		const events: string[] = [];
		const store = gatedResource("store", events);
		const container = new ContainerBuilder()
			.registerSingletonFactory("x", () => recorded("x", events))
			.registerTransientFactory("helper", (current) => {
				current.get("x");
				throw new Error("helper failed");
			})
			.registerSingletonFactory("store", (current) => {
				try {
					current.get("helper");
				} catch {
					// The store works without the helper.
				}
				return store.value;
			})
			.build();
		container.get("store");

		const disposal = container.disposeAsync();
		await flushMicrotasks();
		const startedWhileStoreRuns = [...events];
		store.finish();
		await disposal;

		expect(startedWhileStoreRuns).toContain("x");
	});

	it("adds no edge for a lookup of a creation that throws", async () => {
		const events: string[] = [];
		const first = gatedResource("first", events);
		let attempts = 0;
		const container = new ContainerBuilder()
			.registerSingletonFactory("other", () => recorded("other", events))
			.registerSingletonFactory("first", (current) => {
				attempts++;
				if (attempts === 1) {
					current.get("other");
					throw new Error("first attempt failed");
				}
				return first.value;
			})
			.build();
		expect(() => container.get("first")).toThrow();
		container.get("first");

		const disposal = container.disposeAsync();
		await flushMicrotasks();
		const startedWhileFirstRuns = [...events];
		first.finish();
		await disposal;

		expect(startedWhileFirstRuns).toContain("other");
	});
});

describe("a lookup against a declared edge", () => {
	it("keeps the declared order", () => {
		const events: string[] = [];
		const container = new ContainerBuilder()
			.registerSingletonFactory("second", (current) => {
				current.get("first");
				return recorded("second", events);
			})
			.registerSingletonFactory(
				"first",
				() => recorded("first", events),
				"second",
			)
			.build({ validation: "deferred" });
		container.get("second");

		container.dispose();

		expect(events).toEqual(["first", "second"]);
	});
});

describe("a creation that starts the disposal", () => {
	it("orders the cleanup of its late value by the lookups made before", async () => {
		const events: string[] = [];
		let pending: Promise<void> = Promise.resolve();
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => ({
				async [Symbol.asyncDispose](): Promise<void> {
					events.push("pool");
				},
			}))
			.registerSingletonFactory("outbox", (current) => {
				current.get("pool");
				pending = current.disposeAsync();
				return {
					async [Symbol.asyncDispose](): Promise<void> {
						events.push("outbox");
					},
				};
			})
			.build();

		expect(() => container.get("outbox")).toThrow();
		await pending;

		expect(events).toEqual(["outbox", "pool"]);
	});

	it("keeps no edge of a creation that started a disposal and then failed", async () => {
		const events: string[] = [];
		let aLooksUpB = true;
		const container = new ContainerBuilder()
			.registerScopedFactory("a", (current) => {
				if (aLooksUpB) {
					current.get("b");
					void current.disposeAsync();
					throw new Error("a failed");
				}
				return recorded("a", events);
			})
			.registerScopedFactory("b", (current) => {
				if (!aLooksUpB) {
					current.get("a");
				}
				return recorded("b", events);
			})
			.build();
		const first = container.startScope();
		expect(() => first.get("a")).toThrow();
		aLooksUpB = false;
		const second = container.startScope();
		second.get("b");

		second.dispose();

		// b uses a, so b is cleaned up first.
		expect(events).toEqual(["b", "a"]);
	});

	it("orders a scoped late value by the lookups made before", async () => {
		const events: string[] = [];
		let pending: Promise<void> = Promise.resolve();
		const container = new ContainerBuilder()
			.registerScopedFactory("pool", () => ({
				async [Symbol.asyncDispose](): Promise<void> {
					events.push("pool");
				},
			}))
			.registerScopedFactory("outbox", (current) => {
				current.get("pool");
				pending = current.disposeAsync();
				return {
					async [Symbol.asyncDispose](): Promise<void> {
						events.push("outbox");
					},
				};
			})
			.build();
		const scope = container.startScope();

		expect(() => scope.get("outbox")).toThrow();
		await pending;

		expect(events).toEqual(["outbox", "pool"]);
	});
});

describe("a disposal that starts while a value is created", () => {
	it("disposes the root from a transient that a cached creation resolves", () => {
		const events: string[] = [];
		let disposalError: unknown = "not called";
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => recorded("pool", events))
			.registerTransientFactory("job", (current) => {
				current.get("pool");
				try {
					current.dispose();
					disposalError = undefined;
				} catch (error) {
					disposalError = error;
				}
				return {};
			})
			.registerSingletonFactory("worker", (current) => ({
				job: current.get("job"),
			}))
			.build();

		expect(() => container.get("worker")).toThrow();

		expect(disposalError).toBeUndefined();
		expect(events).toEqual(["pool"]);
	});

	it("keeps a known edge when a later creation looks it up again, starts a disposal, and fails", async () => {
		const events: string[] = [];
		let bystander: { dispose(): void } | undefined;
		const root = new ContainerBuilder()
			.registerScopedFactory("writer", (current) => {
				current.get("connection");
				if (bystander) {
					bystander.dispose();
					throw new Error("writer failed");
				}
				return {
					async dispose(): Promise<void> {
						await Promise.resolve();
						events.push("flush");
					},
				};
			})
			.registerScopedFactory("connection", () => recorded("release", events))
			.build();
		const first = root.startScope();
		first.get("writer");
		const other = root.startScope();
		other.get("connection");
		bystander = other;
		expect(() => root.startScope().get("writer")).toThrow();
		events.length = 0;

		await first.disposeAsync();

		expect(events).toEqual(["flush", "release"]);
	});

	it("orders a late value by its lookups after an earlier disposal used the plan", async () => {
		const events: string[] = [];
		let pending: Promise<void> = Promise.resolve();
		const root = new ContainerBuilder()
			.registerScopedFactory("writer", (current) => {
				current.get("connection");
				pending = current.disposeAsync();
				return {
					async dispose(): Promise<void> {
						await Promise.resolve();
						events.push("flush");
					},
				};
			})
			.registerScopedFactory("connection", () => recorded("release", events))
			.build();
		const warm = root.startScope();
		warm.get("connection");
		await warm.disposeAsync();
		events.length = 0;

		expect(() => root.startScope().get("writer")).toThrow();
		await pending;

		expect(events).toEqual(["flush", "release"]);
	});

	it("orders a sync disposal during a creation without the lookups of an earlier failed creation", () => {
		const events: string[] = [];
		let duringCreation: (() => void) | undefined;
		const root = new ContainerBuilder()
			.registerScopedFactory("writer", (current) => {
				if (duringCreation) {
					current.get("connection");
					duringCreation();
					throw new Error("writer failed");
				}
				return recorded("writer", events);
			})
			.registerScopedFactory("connection", () => recorded("connection", events))
			.registerScopedFactory("clock", () => ({}))
			.registerScopedFactory("job", (current) => {
				current.get("clock");
				duringCreation?.();
				return {};
			})
			.build();
		const first = root.startScope();
		first.get("connection");
		duringCreation = () => first.dispose();
		expect(() => root.startScope().get("writer")).toThrow();
		duringCreation = undefined;
		events.length = 0;
		const second = root.startScope();
		second.get("writer");
		second.get("connection");
		duringCreation = () => second.dispose();

		root.startScope().get("job");

		// No edge between them, so the value created last goes first.
		expect(events).toEqual(["connection", "writer"]);
	});

	it("lets a scope dispose its services when a nested creation disposed the root", async () => {
		const events: string[] = [];
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => ({}))
			.registerScopedFactory("session", () => recorded("session", events))
			.registerScopedFactory("connection", (current) => {
				container.dispose();
				return current.get("pool");
			})
			.registerScopedFactory("repo", (current) => {
				current.get("pool");
				try {
					current.get("connection");
				} catch {
					// The repository works without a connection.
				}
				return {};
			})
			.build();
		const scope = container.startScope();
		scope.get("session");

		expect(() => scope.get("repo")).toThrow();
		await scope.disposeAsync();

		expect(events).toEqual(["session"]);
	});
});

describe("tie-break inside a disposal layer", () => {
	it("disposes the value that finished creation last first", () => {
		const events: string[] = [];
		const container = new ContainerBuilder()
			.registerSingletonFactory("first", () => recorded("first", events))
			.registerSingletonFactory("second", () => recorded("second", events))
			.registerSingletonFactory("third", () => recorded("third", events))
			.build();

		container.get("second");
		container.get("third");
		container.get("first");
		container.dispose();

		expect(events).toEqual(["first", "third", "second"]);
	});

	it("uses the completion order of the scope for its scoped values", () => {
		const events: string[] = [];
		const root = new ContainerBuilder()
			.registerScopedFactory("first", () => recorded("first", events))
			.registerScopedFactory("second", () => recorded("second", events))
			.build();
		const firstScope = root.startScope();
		const secondScope = root.startScope();

		firstScope.get("first");
		firstScope.get("second");
		secondScope.get("second");
		secondScope.get("first");
		firstScope.dispose();
		secondScope.dispose();

		expect(events).toEqual(["second", "first", "first", "second"]);
	});
});

describe("a transient service that a consumer looks up after its creation", () => {
	/** A consumer that declares "client" and looks it up only after its creation. */
	const buildOutbox = (events: string[], lifetime: "singleton" | "scoped") => {
		let open = true;
		const builder = new ContainerBuilder()
			.registerSingletonFactory("pool", () => ({
				dispose(): void {
					open = false;
					events.push("pool");
				},
			}))
			.registerTransientFactory("client", (current) => ({
				pool: current.get("pool"),
			}));
		const outbox = (current: { get(key: "client"): unknown }) => {
			const value = {
				client: undefined as unknown,
				connect(): void {
					value.client = current.get("client");
				},
				dispose(): void {
					events.push(open ? "outbox" : "outbox:pool-closed");
				},
			};
			return value;
		};
		return lifetime === "singleton"
			? builder.registerSingletonFactory("outbox", outbox, "client").build()
			: builder.registerScopedFactory("outbox", outbox, "client").build();
	};

	it.each([
		"dispose",
		"disposeAsync",
	] as const)("disposes the consumer before what the transient looked up, with %s()", async (method) => {
		const events: string[] = [];
		const container = buildOutbox(events, "singleton");
		container.get("outbox").connect();

		await container[method]();

		expect(events).toEqual(["outbox", "pool"]);
	});

	it("disposes a scoped consumer before what the transient looked up", async () => {
		const events: string[] = [];
		const container = buildOutbox(events, "scoped");
		const scope = container.startScope();
		scope.get("outbox").connect();

		await scope.disposeAsync();
		await container.disposeAsync();

		expect(events).toEqual(["outbox", "pool"]);
	});

	it("records the lookups of a transient that another transient resolves", () => {
		const events: string[] = [];
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => recorded("pool", events))
			.registerTransientFactory("connection", (current) => ({
				pool: current.get("pool"),
			}))
			.registerTransientFactory("client", (current) => ({
				connection: current.get("connection"),
			}))
			.registerSingletonFactory(
				"outbox",
				(current) => {
					const outbox = recorded("outbox", events);
					return Object.assign(outbox, {
						connect: () => current.get("client"),
					});
				},
				"client",
			)
			.build();
		container.get("outbox").connect();

		container.dispose();

		expect(events).toEqual(["outbox", "pool"]);
	});

	it("records a multi-registration key that a transient looks up", () => {
		const events: string[] = [];
		const container = new ContainerBuilder()
			.addSingletonFactory("pools", () => recorded("pool", events))
			.registerTransientFactory("client", (current) => ({
				pools: current.getAll("pools"),
			}))
			.registerSingletonFactory(
				"outbox",
				(current) => {
					const outbox = recorded("outbox", events);
					return Object.assign(outbox, {
						connect: () => current.get("client"),
					});
				},
				"client",
			)
			.build();
		container.get("outbox").connect();

		container.dispose();

		expect(events).toEqual(["outbox", "pool"]);
	});

	it("adds no edge for a transient that looked up a key and then threw", async () => {
		const events: string[] = [];
		const outbox = gatedResource("outbox", events);
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => recorded("pool", events))
			.registerTransientFactory("client", (current) => {
				current.get("pool");
				throw new Error("client failed");
			})
			.registerSingletonFactory("outbox", () => outbox.value, "client")
			.build();
		container.get("outbox");
		expect(() => container.get("client")).toThrow();

		const disposal = container.disposeAsync();
		await flushMicrotasks();
		const startedWhileOutboxRuns = [...events];
		outbox.finish();
		await disposal;

		expect(startedWhileOutboxRuns).toContain("pool");
	});

	it("keeps the plan of a surviving scope when a transient disposes the root", async () => {
		const events: string[] = [];
		let root: { dispose(): void } | undefined;
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => recorded("pool", events))
			.registerScopedFactory("connection", () => recorded("connection", events))
			.registerScopedFactory("session", (current) => {
				current.get("connection");
				return recorded("session", events);
			})
			.registerTransientFactory("job", (current) => {
				current.get("pool");
				root?.dispose();
				return {};
			})
			.build();
		root = container;
		const scope = container.startScope();
		scope.get("session");

		container.get("job");
		scope.dispose();

		expect(events).toEqual(["pool", "session", "connection"]);
	});

	it("records a lookup that a transient makes after it resolved another transient", () => {
		const events: string[] = [];
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => recorded("pool", events))
			.registerTransientFactory("options", () => ({ retries: 3 }))
			.registerTransientFactory("client", (current) => ({
				options: current.get("options"),
				pool: current.get("pool"),
			}))
			.registerSingletonFactory(
				"outbox",
				(current) => {
					const outbox = recorded("outbox", events);
					return Object.assign(outbox, {
						connect: () => current.get("client"),
					});
				},
				"client",
			)
			.build();
		container.get("outbox").connect();

		container.dispose();

		expect(events).toEqual(["outbox", "pool"]);
	});

	it("keeps the declared order of a surviving scope when a transient disposes the root", () => {
		const events: string[] = [];
		let root: { dispose(): void } | undefined;
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => recorded("pool", events))
			.registerScopedFactory("connection", () => recorded("connection", events))
			.registerScopedFactory(
				"session",
				(current) => {
					const session = recorded("session", events);
					return Object.assign(session, {
						open: () => current.get("connection"),
					});
				},
				"connection",
			)
			.registerTransientFactory("job", (current) => {
				current.get("pool");
				root?.dispose();
				return {};
			})
			.build();
		root = container;
		const scope = container.startScope();
		scope.get("session").open();

		container.get("job");
		scope.dispose();

		expect(events).toEqual(["pool", "session", "connection"]);
	});

	it("records the lookups of each transient that the application resolves in turn", () => {
		const events: string[] = [];
		const outbox = (name: string, client: "first" | "second") => {
			return (current: { get(key: string): unknown }) =>
				Object.assign(recorded(name, events), {
					connect: () => current.get(client),
				});
		};
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => recorded("pool", events))
			.registerTransientFactory("first", () => ({}))
			.registerTransientFactory("second", (current) => ({
				pool: current.get("pool"),
			}))
			.registerSingletonFactory("outbox", outbox("outbox", "second"), "second")
			.build();
		container.get("first");
		container.get("outbox").connect();

		container.dispose();

		expect(events).toEqual(["outbox", "pool"]);
	});

	it("records the lookups of a transient that a consumer looks up while another value is created", () => {
		const events: string[] = [];
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => recorded("pool", events))
			.registerTransientFactory("client", (current) => ({
				pool: current.get("pool"),
			}))
			.registerSingletonFactory(
				"outbox",
				(current) =>
					Object.assign(recorded("outbox", events), {
						connect: () => current.get("client"),
					}),
				"client",
			)
			.registerSingletonFactory("server", ["outbox"], (outbox) => {
				outbox.connect();
				return {};
			})
			.build();
		container.get("server");

		container.dispose();

		expect(events).toEqual(["outbox", "pool"]);
	});

	it("records the lookups of a transient that a consumer looks up while another transient is created", () => {
		const events: string[] = [];
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => recorded("pool", events))
			.registerTransientFactory("client", (current) => ({
				pool: current.get("pool"),
			}))
			.registerSingletonFactory(
				"outbox",
				(current) =>
					Object.assign(recorded("outbox", events), {
						connect: () => current.get("client"),
					}),
				"client",
			)
			.registerTransientFactory("job", ["outbox"], (outbox) => {
				outbox.connect();
				return {};
			})
			.registerTransientFactory("runner", (current) => current.get("job"))
			.build();
		container.get("runner");

		container.dispose();

		expect(events).toEqual(["outbox", "pool"]);
	});

	it.each([
		"key-array",
		"constructor",
	] as const)("records what other code looks up while a %s transient is created inside a creation", async (form) => {
		const events: string[] = [];
		let open = true;
		class Client {
			constructor(readonly registry: { pool(): unknown }) {
				registry.pool();
			}
		}
		const base = new ContainerBuilder()
			.registerSingletonFactory("pool", () => ({
				async dispose(): Promise<void> {
					await null;
					open = false;
					events.push("pool");
				},
			}))
			.registerSingletonFactory("registry", (current) => ({
				pool: () => current.get("pool"),
			}));
		const withClient =
			form === "key-array"
				? base.registerTransientFactory("client", ["registry"], (registry) => ({
						pool: registry.pool(),
					}))
				: base.registerTransient("client", Client, ["registry"]);
		const container = withClient
			.registerSingletonFactory("outbox", (current) => {
				current.get("client");
				return {
					async dispose(): Promise<void> {
						await null;
						events.push(open ? "outbox" : "outbox:pool-closed");
					},
				};
			})
			.build();
		container.get("registry");
		container.get("outbox");

		await container.disposeAsync();

		expect(events).toEqual(["outbox", "pool"]);
	});

	it("disposes the root during a key-array transient that other code made a lookup for", () => {
		let root: { dispose(): void } | undefined;
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => ({ dispose(): void {} }))
			.registerSingletonFactory("registry", (current) => ({
				shutdown: () => {
					current.get("pool");
					root?.dispose();
				},
			}))
			.registerTransientFactory("job", ["registry"], (registry) => {
				registry.shutdown();
				return {};
			})
			.registerSingletonFactory("outbox", (current) => {
				current.get("job");
				return {};
			})
			.build();
		root = container;
		container.get("registry");

		expect(() => container.get("outbox")).toThrow(ContainerDisposedError);
	});

	it("keeps a consumer before what a transient looked up when the transient edge closes a cycle", async () => {
		const events: string[] = [];
		const consumer = gatedResource("consumer", events);
		let usePool = false;
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", (current) => {
				current.get("job");
				return recorded("pool", events);
			})
			.registerTransientFactory("job", (current) =>
				usePool ? { pool: current.get("pool") } : {},
			)
			.registerSingletonFactory("consumer", (current) => {
				current.get("job");
				return consumer.value;
			})
			.build();
		container.get("pool");
		usePool = true;
		container.get("consumer");

		const disposal = container.disposeAsync();
		await flushMicrotasks();
		const startedWhileConsumerRuns = [...events];
		consumer.finish();
		await disposal;

		expect(startedWhileConsumerRuns).toEqual(["consumer:start"]);
	});

	it.each([
		"before",
		"after",
	] as const)("keeps an observed edge of a created value when a transient registered %s it closes a cycle", (position) => {
		const events: string[] = [];
		let outboxOpen = true;
		let builder = new ContainerBuilder();
		const client = (current: { get(key: "registry"): unknown }) => ({
			registry: current.get("registry"),
		});
		if (position === "before") {
			builder = builder.registerTransientFactory(
				"client",
				client as never,
			) as never;
		}
		builder = builder.registerSingletonFactory(
			"registry",
			(current: { get(key: string): unknown }) => {
				current.get("outbox");
				return {
					dispose(): void {
						events.push(outboxOpen ? "registry" : "registry:outbox-closed");
					},
				};
			},
		) as never;
		if (position === "after") {
			builder = builder.registerTransientFactory(
				"client",
				client as never,
			) as never;
		}
		const container = (builder as any)
			.registerSingletonFactory(
				"outbox",
				(current: { get(key: string): unknown }) => ({
					connect: () => current.get("client"),
					dispose(): void {
						outboxOpen = false;
						events.push("outbox");
					},
				}),
				"client",
			)
			.build();
		container.get("registry");
		container.get("outbox").connect();

		container.dispose();

		expect(events).toEqual(["registry", "outbox"]);
	});

	it.each([
		"singleton",
		"scoped",
	] as const)("cleans a %s late value before what a transient looked up when the transient starts the disposal", async (lifetime) => {
		const events: string[] = [];
		let poolOpen = true;
		let disposal: Promise<void> | undefined;
		const pool = () => ({
			async [Symbol.asyncDispose](): Promise<void> {
				events.push("pool");
				poolOpen = false;
			},
		});
		const outbox = (current: { get(key: "client"): unknown }) => ({
			client: current.get("client"),
			async [Symbol.asyncDispose](): Promise<void> {
				await new Promise((resolve) => setTimeout(resolve, 0));
				events.push(poolOpen ? "outbox" : "outbox:pool-closed");
			},
		});
		const client = (current: {
			get(key: "pool"): unknown;
			disposeAsync(): Promise<void>;
		}) => {
			const value = { pool: current.get("pool") };
			disposal = current.disposeAsync();
			return value;
		};
		const container =
			lifetime === "singleton"
				? new ContainerBuilder()
						.registerSingletonFactory("pool", pool)
						.registerTransientFactory("client", client as never)
						.registerSingletonFactory("outbox", outbox as never)
						.build()
				: new ContainerBuilder()
						.registerScopedFactory("pool", pool)
						.registerTransientFactory("client", client as never)
						.registerScopedFactory("outbox", outbox as never)
						.build();
		const owner = lifetime === "singleton" ? container : container.startScope();

		expect(() => owner.get("outbox" as never)).toThrow(ContainerDisposedError);
		await disposal;

		expect(events).toEqual(["outbox", "pool"]);
	});

	it("orders a late value after what a running transient looked up when the transient edge closes a cycle", async () => {
		const events: string[] = [];
		let poolOpen = true;
		let disposal: Promise<void> | undefined;
		const container = new ContainerBuilder()
			.registerSingletonFactory(
				"pool",
				() => ({
					async [Symbol.asyncDispose](): Promise<void> {
						events.push("pool");
						poolOpen = false;
					},
				}),
				"client",
			)
			.registerTransientFactory("client", (current) => {
				const pool = current.get("pool");
				disposal = current.disposeAsync();
				return { pool };
			})
			.registerSingletonFactory("outbox", (current) => ({
				client: current.get("client"),
				async [Symbol.asyncDispose](): Promise<void> {
					await new Promise((resolve) => setTimeout(resolve, 0));
					events.push(poolOpen ? "outbox" : "outbox:pool-closed");
				},
			}))
			.build();

		expect(() => container.get("outbox")).toThrow(ContainerDisposedError);
		await disposal;

		expect(events).toEqual(["outbox", "pool"]);
	});

	it.each([
		"without",
		"after",
	] as const)("lets a running creation in another scope change only its own edges, %s a transient warm-up", async (warmUp) => {
		const events: string[] = [];
		let first: { disposeAsync(): Promise<void> } | undefined;
		let disposeFirst = false;
		let disposal: Promise<void> | undefined;
		const resource = (name: string, slow = false) => ({
			async [Symbol.asyncDispose](): Promise<void> {
				events.push(`${name}:start`);
				if (slow) {
					await new Promise((resolve) => setTimeout(resolve, 0));
				}
				events.push(`${name}:end`);
			},
		});
		const container = new ContainerBuilder()
			.registerScopedFactory("pool", () => resource("pool"), "a")
			.registerScopedFactory("a", (current) => {
				current.get("pool");
				if (disposeFirst) {
					disposal = first?.disposeAsync();
				}
				return resource("a");
			})
			.registerTransientFactory("t", () => ({}))
			.registerScopedFactory("x", (current) => ({ t: current.get("t") }))
			.registerScopedFactory("c", (current) => {
				current.get("a");
				return resource("c", true);
			})
			.build();
		if (warmUp === "after") {
			container.startScope().get("x");
		}
		const scope = container.startScope();
		first = scope;
		scope.get("c");
		disposeFirst = true;

		container.startScope().get("c");
		await disposal;

		expect(events).toEqual([
			"pool:start",
			"pool:end",
			"c:start",
			"c:end",
			"a:start",
			"a:end",
		]);
	});

	it("starts independent cleanups of a scope in registration order", async () => {
		const log: string[] = [];
		const service = (name: string) => ({ dispose: () => void log.push(name) });
		let throughLink = true;
		const root = new ContainerBuilder()
			.registerScopedFactory("first", () => service("first"))
			.registerScopedFactory("second", () => service("second"))
			.registerScopedFactory("link", ["first"], () => ({}))
			.registerScopedFactory("consumer", (container) => {
				container.get("second");
				if (throughLink) container.get("link");
				return service("consumer");
			})
			.build();
		root.startScope().get("consumer");
		throughLink = false;
		// This scope reaches "first" only through "link", which it did not create.
		const scope = root.startScope();
		scope.get("first");
		scope.get("consumer");

		await scope.disposeAsync();

		expect(log).toEqual(["consumer", "first", "second"]);
	});
});
