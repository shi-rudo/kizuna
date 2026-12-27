import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { ContainerBuilder, ContainerDisposedError } from "../src";
import { unhandledRejectionsOf } from "./support/unhandled-rejections";

const failure = new Error("unavailable");
const failing = () => Promise.reject(failure);

/** The Factories guide states that an ignored rejection stays visible to the runtime. */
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

/** A failed resolution takes its delivery back. It hides no later rejection. */
describe("a cached Promise of a failed resolution", () => {
	const boom = () => {
		throw new Error("config");
	};
	const pendingDb = () => {
		let reject = () => {};
		const builder = new ContainerBuilder()
			.registerSingletonFactory(
				"db",
				() =>
					new Promise<never>((_, fail) => {
						reject = () => fail(failure);
					}),
			)
			.registerTransientFactory("config", boom)
			.registerSingletonFactory("repo", ["db", "config"], (db) => ({ db }));
		return { builder, reject: () => reject() };
	};

	it("is not unhandled when nobody else requests it", async () => {
		const { builder, reject } = pendingDb();
		const container = builder.build();

		const unhandled = await unhandledRejectionsOf(() => {
			expect(() => container.get("repo")).toThrow("config");
			reject();
		});

		expect(unhandled).toEqual([]);
	});

	it("is unhandled when a later caller ignores it", async () => {
		const { builder, reject } = pendingDb();
		const container = builder.build();

		const unhandled = await unhandledRejectionsOf(() => {
			expect(() => container.get("repo")).toThrow("config");
			const db = container.get("db");
			expect(container.get("db")).toBe(db);
			reject();
		});

		expect(unhandled).toEqual([failure]);
	});

	it("is unhandled when a borrower ignores it later", async () => {
		const { builder, reject } = pendingDb();
		const owner = builder.build();
		const borrower = new ContainerBuilder()
			.borrowSingletonFrom(owner, "db")
			.build();

		const unhandled = await unhandledRejectionsOf(() => {
			expect(() => owner.get("repo")).toThrow("config");
			borrower.get("db");
			reject();
		});

		expect(unhandled).toEqual([failure]);
	});

	it("stays unhandled for an earlier caller that ignored it", async () => {
		const { builder, reject } = pendingDb();
		const container = builder.build();

		const unhandled = await unhandledRejectionsOf(() => {
			container.get("db");
			expect(() => container.get("repo")).toThrow("config");
			reject();
		});

		expect(unhandled).toEqual([failure]);
	});

	it("is not unhandled after several failed resolutions", async () => {
		const { builder, reject } = pendingDb();
		const container = builder.build();

		const unhandled = await unhandledRejectionsOf(() => {
			expect(() => container.get("repo")).toThrow("config");
			expect(() => container.get("repo")).toThrow("config");
			reject();
		});

		expect(unhandled).toEqual([]);
	});

	it("retries after a rejection of the renewed Promise", async () => {
		const { builder, reject } = pendingDb();
		const container = builder.build();
		expect(() => container.get("repo")).toThrow("config");
		const renewed = container.get("db");

		reject();
		await expect(renewed).rejects.toBe(failure);

		const retried = container.get("db");
		expect(retried).not.toBe(renewed);
		reject();
		await expect(retried).rejects.toBe(failure);
	});

	it("adds no layer to the Promise with each failed resolution", async () => {
		async function turnsToReject(failures: number): Promise<number> {
			const { builder, reject } = pendingDb();
			const container = builder.build();
			for (let index = 0; index < failures; index++) {
				expect(() => container.get("repo")).toThrow("config");
			}
			let settled = false;
			void (container.get("db") as Promise<unknown>).catch(() => {
				settled = true;
			});
			await Promise.resolve();
			reject();
			let turns = 0;
			while (!settled) {
				turns++;
				await Promise.resolve();
			}
			return turns;
		}

		expect(await turnsToReject(50)).toBe(await turnsToReject(1));
	});

	it("cleans up the value of a renewed Promise once", async () => {
		const disposed = vi.fn();
		const container = new ContainerBuilder()
			.registerSingletonFactory("db", async () => ({ dispose: disposed }))
			.registerTransientFactory("config", boom)
			.registerSingletonFactory("repo", ["db", "config"], (db) => ({ db }))
			.registerSingletonFactory("alias", ["db"], (db) => db)
			.build();
		expect(() => container.get("repo")).toThrow("config");
		await container.get("db");
		await container.get("alias");

		await container.disposeAsync();

		expect(disposed).toHaveBeenCalledTimes(1);
	});
});

/** A factory that looks up its dependencies takes them back too. */
describe("a cached Promise that a failed factory looked up", () => {
	type Lookup = { get(key: string): unknown; getAll(key: string): unknown[] };
	const boom = (): never => {
		throw new Error("config");
	};

	function setup(factory: (provider: Lookup) => unknown) {
		return new ContainerBuilder()
			.registerSingletonFactory("db", failing)
			.addSingletonFactory("handlers", failing)
			.registerTransientFactory("config", boom)
			.registerSingletonFactory("repo", factory as never)
			.build({ validation: "deferred" }) as unknown as Lookup;
	}

	it.each([
		["once", (p: Lookup) => [p.get("db"), p.get("config")]],
		["twice", (p: Lookup) => [p.get("db"), p.get("db"), p.get("config")]],
		["through getAll", (p: Lookup) => [p.getAll("handlers"), boom()]],
	])("is not unhandled when looked up %s", async (_name, factory) => {
		const container = setup(factory);

		const unhandled = await unhandledRejectionsOf(() => {
			expect(() => container.get("repo")).toThrow();
		});

		expect(unhandled).toEqual([]);
	});

	it("is unhandled when a later caller ignores it", async () => {
		const container = setup((p) => [p.get("db"), p.get("config")]);

		const unhandled = await unhandledRejectionsOf(() => {
			expect(() => container.get("repo")).toThrow();
			container.get("db");
		});

		expect(unhandled).toEqual([failure]);
	});

	it("is not unhandled after a failed transient factory", async () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("db", failing)
			.registerTransientFactory("job", (p) => [p.get("db"), boom()])
			.build();

		const unhandled = await unhandledRejectionsOf(() => {
			expect(() => container.get("job")).toThrow();
		});

		expect(unhandled).toEqual([]);
	});

	it("is not unhandled when a transient passed it on before the failure", async () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("db", failing)
			.registerTransientFactory("job", (p) => ({ db: p.get("db") }))
			.registerSingletonFactory("repo", (p) => [p.get("job"), boom()])
			.build();

		const unhandled = await unhandledRejectionsOf(() => {
			expect(() => container.get("repo")).toThrow();
		});

		expect(unhandled).toEqual([]);
	});

	it("stays unhandled when a cached service that was created holds it", async () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("db", failing)
			.registerSingletonFactory("holder", (p) => ({ db: p.get("db") }))
			.registerSingletonFactory("repo", (p) => [p.get("holder"), boom()])
			.build();

		const unhandled = await unhandledRejectionsOf(() => {
			expect(() => container.get("repo")).toThrow();
		});

		expect(unhandled).toEqual([failure]);
	});

	it("stays unhandled when the factory catches the failure", async () => {
		const container = setup((p) => {
			p.get("db");
			try {
				p.get("config");
			} catch {
				return "fallback";
			}
		});

		const unhandled = await unhandledRejectionsOf(() => {
			container.get("repo");
		});

		expect(unhandled).toEqual([failure]);
	});

	it("is not unhandled when a borrower's factory fails", async () => {
		const owner = new ContainerBuilder()
			.registerSingletonFactory("db", failing)
			.build();
		const borrower = new ContainerBuilder()
			.borrowSingletonFrom(owner, "db")
			.registerSingletonFactory("repo", (p) => [p.get("db"), boom()])
			.build();

		const unhandled = await unhandledRejectionsOf(() => {
			expect(() => borrower.get("repo")).toThrow();
		});

		expect(unhandled).toEqual([]);
	});
});

describe("a transient Promise of a failed resolution", () => {
	const boom = (): never => {
		throw new Error("config");
	};

	it("is not unhandled when a factory looked it up", async () => {
		const container = new ContainerBuilder()
			.registerTransientFactory("db", failing)
			.registerSingletonFactory("repo", (p) => [p.get("db"), boom()])
			.build();

		const unhandled = await unhandledRejectionsOf(() => {
			expect(() => container.get("repo")).toThrow();
		});

		expect(unhandled).toEqual([]);
	});

	it("stays unhandled inside an array service of a failed group", async () => {
		let reject = () => {};
		const jobs = [
			new Promise<never>((_, fail) => {
				reject = () => fail(failure);
			}),
		];
		const container = new ContainerBuilder()
			.addTransientFactory("jobs", () => jobs)
			.addTransientFactory("jobs", boom as () => typeof jobs)
			.build();

		const unhandled = await unhandledRejectionsOf(() => {
			expect(() => container.getAll("jobs")).toThrow();
			reject();
		});

		expect(unhandled).toEqual([failure]);
	});
});

/** Looking for a Promise must not break the resolution of another value. */
describe("a transient value that resists inspection", () => {
	class Tagged {
		readonly #name = "user";
		get [Symbol.toStringTag](): string {
			return this.#name;
		}
	}

	it.each([
		["a class with a private toStringTag", () => new Tagged()],
		[
			"a proxy that rejects getPrototypeOf",
			() =>
				new Proxy(
					{},
					{
						getPrototypeOf: () => {
							throw new Error("strict mock");
						},
					},
				),
		],
	])("resolves as a dependency: %s", (_name, create) => {
		const container = new ContainerBuilder()
			.registerTransientFactory("value", create)
			.registerSingletonFactory("service", ["value"], () => "ok")
			.build();

		expect(container.get("service")).toBe("ok");
	});

	it("resolves as a dependency when registered as a class", () => {
		const container = new ContainerBuilder()
			.registerTransient("value", Tagged)
			.registerSingletonFactory("service", ["value"], () => "ok")
			.build();

		expect(container.get("service")).toBe("ok");
	});
});

/** The log of received Promises must be empty between resolutions. */
describe("the resolution log", () => {
	const log = () =>
		(globalThis as { [key: symbol]: unknown })[
			Symbol.for("@shirudo/kizuna.resolutions.v1")
		] as { open: number; received: unknown[] };

	it.each([
		"a singleton",
		"a transient",
		"a group",
		"a failed resolution",
	])("holds nothing after %s", (kind) => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("db", async () => 1)
			.registerSingletonFactory("repo", ["db"], (db) => ({ db }))
			.registerTransientFactory("job", ["db"], (db) => ({ db }))
			.addTransientFactory("jobs", () => Promise.resolve(1))
			.registerTransientFactory("boom", (): never => {
				throw new Error("config");
			})
			.registerSingletonFactory("broken", ["db", "boom"], () => 1)
			.build();

		if (kind === "a singleton") container.get("repo");
		if (kind === "a transient") container.get("job");
		if (kind === "a group") container.getAll("jobs");
		if (kind === "a failed resolution") {
			expect(() => container.get("broken")).toThrow();
		}
		container.get("db");

		expect(log()).toEqual({ open: 0, received: [] });
	});
});

describe("ownership of a renewed Promise", () => {
	it("reports its rejection once when a factory returns it", async () => {
		let reject = () => {};
		let kept: Promise<unknown> | undefined;
		const container = new ContainerBuilder()
			.registerSingletonFactory(
				"db",
				() =>
					new Promise<never>((_, fail) => {
						reject = () => fail(failure);
					}),
			)
			.registerTransientFactory("boom", (): never => {
				throw new Error("config");
			})
			.registerSingletonFactory("broken", ["db", "boom"], () => 1)
			.registerSingletonFactory("alias", () => kept)
			.build();
		expect(() => container.get("broken")).toThrow();
		kept = container.get("db");
		void kept?.catch(() => {});
		void (container.get("alias") as Promise<unknown>).catch(() => {});

		const disposal = container.disposeAsync();
		await Promise.resolve();
		reject();

		await expect(disposal).rejects.toMatchObject({
			failures: [{ error: failure }],
		});
	});
});

describe("what a transient service received", () => {
	const boom = (): never => {
		throw new Error("config");
	};

	it("stays unhandled when it passes on a Promise that others hold", async () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("db", failing)
			.registerTransientFactory("alias", (p) => p.get("db"))
			.registerSingletonFactory("repo", (p) => [p.get("alias"), boom()])
			.build();

		const unhandled = await unhandledRejectionsOf(() => {
			container.get("db");
			expect(() => container.get("repo")).toThrow();
		});

		expect(unhandled).toEqual([failure]);
	});

	it("stays unhandled when its resolution succeeds", async () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("db", failing)
			.registerTransientFactory("job", (p) => ({ db: p.get("db") }))
			.build();

		const unhandled = await unhandledRejectionsOf(() => {
			container.get("job");
		});

		expect(unhandled).toEqual([failure]);
	});

	it("stays with the service around it when both succeed", async () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("db", failing)
			.registerTransientFactory("job", (p) => ({ db: p.get("db") }))
			.registerTransientFactory("batch", (p) => [p.get("job")])
			.build();

		const unhandled = await unhandledRejectionsOf(() => {
			container.get("batch");
		});

		expect(unhandled).toEqual([failure]);
	});
});

/** A shutdown during a resolution must not end the process either. */
describe("a Promise of a lifecycle that closes during the resolution", () => {
	it("stays unhandled for an earlier caller of a scope that closes", async () => {
		let close = () => {};
		const scope = new ContainerBuilder()
			.registerScopedFactory("db", failing)
			.registerScopedFactory("alias", (p) => p.get("db"))
			.registerScopedFactory("repo", (p) => {
				p.get("alias");
				close();
				throw new Error("config");
			})
			.build()
			.startScope();
		close = () => scope.dispose();

		const unhandled = await unhandledRejectionsOf(() => {
			scope.get("alias");
			expect(() => scope.get("repo")).toThrow();
		});

		expect(unhandled).toEqual([failure]);
	});

	it("is not unhandled while its cleanup waits for a free slot", async () => {
		const slow = Promise.withResolvers<void>();
		let armed = false;
		let close = () => {};
		// Reading then on this dependency closes the container, after the
		// factory of its consumer has returned.
		const trap = {
			// biome-ignore lint/suspicious/noThenProperty: the getter is the trap
			get then(): undefined {
				if (armed) {
					armed = false;
					close();
				}
				return undefined;
			},
		};
		const container = new ContainerBuilder()
			.registerSingletonFactory("trap", () => trap)
			.registerSingletonFactory("slow", () => ({
				[Symbol.asyncDispose]: () => slow.promise,
			}))
			.registerSingletonFactory("repo", (p) => {
				p.get("trap");
				armed = true;
				return failing();
			})
			.build({ maxAsyncDisposalConcurrency: 1 });
		container.get("trap");
		// Its cleanup takes the only slot before that of the late value.
		container.get("slow");
		let disposal: Promise<unknown> = Promise.resolve();
		close = () => {
			disposal = container.disposeAsync().catch((error) => error);
		};

		const unhandled = await unhandledRejectionsOf(() => {
			expect(() => container.get("repo")).toThrow(ContainerDisposedError);
		});
		slow.resolve();
		await disposal;

		expect(unhandled).toEqual([]);
	});
});

/** An old Promise that rejects must not evict a value that was created since. */
describe("a renewed Promise that rejects late", () => {
	it("keeps the value that replaced it", async () => {
		const lost: number[] = [];
		// The order of the two evictions and the lookup depends on the turn.
		for (let turns = 0; turns < 8; turns++) {
			let reject = () => {};
			const container = new ContainerBuilder()
				.registerSingletonFactory(
					"db",
					() =>
						new Promise<never>((_, fail) => {
							reject = () => fail(failure);
						}),
				)
				.registerTransientFactory("boom", (): never => {
					throw new Error("config");
				})
				.registerSingletonFactory("repo", ["db", "boom"], () => 1)
				.build();
			const get = () => {
				const value = container.get("db") as Promise<unknown>;
				void value.catch(() => {});
				return value;
			};
			expect(() => container.get("repo")).toThrow("config");
			await Promise.resolve();

			reject();
			for (let turn = 0; turn < turns; turn++) {
				await Promise.resolve();
			}
			let replacement: Promise<unknown> | undefined;
			queueMicrotask(() => {
				replacement = get();
			});
			const renewed = get();
			await Promise.resolve();
			await Promise.resolve();
			if (replacement !== renewed && get() !== replacement) {
				lost.push(turns);
			}
		}

		expect(lost).toEqual([]);
	});
});

/** A transient Promise is recorded, also one of another realm. */
describe("a Promise of another realm that a failed resolution received", () => {
	it("is not unhandled", async () => {
		const foreign = runInNewContext("(error) => () => Promise.reject(error)")(
			failure,
		) as () => Promise<never>;
		const container = new ContainerBuilder()
			.registerTransientFactory("db", foreign)
			.registerSingletonFactory("repo", (p) => {
				p.get("db");
				throw new Error("config");
			})
			.build();

		const unhandled = await unhandledRejectionsOf(() => {
			expect(() => container.get("repo")).toThrow("config");
		});

		expect(unhandled).toEqual([]);
	});
});
