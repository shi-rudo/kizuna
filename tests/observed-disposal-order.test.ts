import { describe, expect, it } from "vitest";
import { ContainerBuilder } from "../src";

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
			.build();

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

	it("keeps the edge of the first registration for a cycle that lookups in two scopes form", () => {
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

		// The edge of the registration that comes first stays: a before b.
		expect(events).toEqual(["a", "b", "a", "b"]);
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
			.build({ validation: "deferred" });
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
