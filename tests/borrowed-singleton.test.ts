import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import {
	ContainerBuilder,
	DisposalError,
	interfaceToken,
	SingletonBorrowError,
} from "../src";

type BunRuntime = { gc(force: boolean): void };

/** Runs a full garbage collection in Node.js and in Bun. */
const collectGarbage: () => void = (() => {
	const exposed = (globalThis as { gc?: () => void }).gc;
	if (typeof exposed === "function") {
		return () => exposed();
	}
	const bun = (globalThis as { Bun?: BunRuntime }).Bun;
	if (bun) {
		return () => bun.gc(true);
	}
	setFlagsFromString("--expose-gc");
	return runInNewContext("gc") as () => void;
})();

/**
 * Collects garbage until `ref` is empty, ten times at most. A WeakRef keeps
 * its target until the current task ends, so each try waits for a new task.
 */
const isCollected = async (ref: WeakRef<object>): Promise<boolean> => {
	for (let attempt = 0; attempt < 10 && ref.deref() !== undefined; attempt++) {
		await new Promise((resolve) => setTimeout(resolve, 10));
		collectGarbage();
	}
	return ref.deref() === undefined;
};

describe("borrowSingletonFrom()", () => {
	it("resolves the singleton from the source container", () => {
		class Logger {}

		const source = new ContainerBuilder()
			.registerSingleton("Logger", Logger)
			.build();
		const borrower = new ContainerBuilder()
			.borrowSingletonFrom(source, "Logger")
			.build();

		expect(borrower.get("Logger")).toBe(source.get("Logger"));
	});

	it("rejects a scoped source registration", () => {
		class RequestContext {}

		const source = new ContainerBuilder()
			.registerScoped("RequestContext", RequestContext)
			.build();

		expect(() =>
			new ContainerBuilder().borrowSingletonFrom(source, "RequestContext"),
		).toThrow(
			"Cannot borrow service 'RequestContext'. The source registration is scoped. Only singleton registrations can be borrowed.",
		);
	});

	it("rejects a transient source registration", () => {
		class RequestId {}

		const source = new ContainerBuilder()
			.registerTransient("RequestId", RequestId)
			.build();

		expect(() =>
			new ContainerBuilder().borrowSingletonFrom(source, "RequestId"),
		).toThrow(
			"Cannot borrow service 'RequestId'. The source registration is transient. Only singleton registrations can be borrowed.",
		);
	});

	it("rejects a multi-service source registration", () => {
		class FirstPlugin {}
		class SecondPlugin {}

		const source = new ContainerBuilder()
			.addSingleton("plugins", FirstPlugin)
			.addSingleton("plugins", SecondPlugin)
			.build();

		expect(() =>
			new ContainerBuilder().borrowSingletonFrom(source, "plugins"),
		).toThrow(
			"Cannot borrow service 'plugins'. Multi-service registrations are not supported.",
		);
	});

	it("rejects a service locator that is not a Kizuna container", () => {
		expect(() =>
			new ContainerBuilder().borrowSingletonFrom(
				{} as never,
				"Logger" as never,
			),
		).toThrow("The source must be a compatible Kizuna root container");
	});

	it.each([
		null,
		undefined,
	])("rejects %s as the source with its own error", (source) => {
		let error: unknown;
		try {
			new ContainerBuilder().borrowSingletonFrom(
				source as never,
				"Logger" as never,
			);
		} catch (caught) {
			error = caught;
		}

		expect(error).toBeInstanceOf(SingletonBorrowError);
		expect(error).toMatchObject({
			code: "SINGLETON_BORROW_FAILED",
			serviceKey: "Logger",
			reason: "INCOMPATIBLE_SOURCE",
		});
	});

	it("rejects a malformed borrow capability", () => {
		const source = {
			[Symbol.for("@shirudo/kizuna.borrowable-source.v1")]() {
				return {};
			},
		};

		expect(() =>
			new ContainerBuilder().borrowSingletonFrom(
				source as never,
				"Logger" as never,
			),
		).toThrow("The source returned an invalid singleton reference");
	});

	it.each([
		null,
		undefined,
	])("rejects a borrow capability that returns %s as the reference", (reference) => {
		const source = {
			[Symbol.for("@shirudo/kizuna.borrowable-source.v1")]() {
				return reference;
			},
		};

		let error: unknown;
		try {
			new ContainerBuilder().borrowSingletonFrom(
				source as never,
				"Logger" as never,
			);
		} catch (caught) {
			error = caught;
		}

		expect(error).toBeInstanceOf(SingletonBorrowError);
		expect(error).toMatchObject({
			code: "SINGLETON_BORROW_FAILED",
			reason: "INVALID_REFERENCE",
		});
	});

	it("accepts a reference that is a function with a resolve method", () => {
		const logger = {};
		const reference = Object.assign(() => undefined, {
			resolve: () => logger,
		});
		const source = {
			[Symbol.for("@shirudo/kizuna.borrowable-source.v1")]() {
				return reference;
			},
		};

		const borrower = new ContainerBuilder()
			.borrowSingletonFrom(source as never, "Logger" as never)
			.build();

		expect(borrower.get("Logger" as never)).toBe(logger);
	});

	it("rejects a missing source key at runtime", () => {
		class Logger {}

		const source = new ContainerBuilder()
			.registerSingleton("Logger", Logger)
			.build();

		expect(() =>
			new ContainerBuilder().borrowSingletonFrom(source, "Missing" as never),
		).toThrow(
			"Cannot borrow service 'Missing'. The source has no such registration.",
		);
	});

	it("rejects a child scope as the source", () => {
		class Logger {}

		const owner = new ContainerBuilder()
			.registerSingleton("Logger", Logger)
			.build();
		const sourceScope = owner.startScope();

		expect(() =>
			new ContainerBuilder().borrowSingletonFrom(
				sourceScope as never,
				"Logger" as never,
			),
		).toThrow(
			"Cannot borrow service 'Logger'. The source is a scope. Use the root container that owns the singleton.",
		);
	});

	it("rejects a registration that the source borrowed", () => {
		class Logger {}

		const owner = new ContainerBuilder()
			.registerSingleton("Logger", Logger)
			.build();
		const firstBorrower = new ContainerBuilder()
			.borrowSingletonFrom(owner, "Logger")
			.build();

		expect(() =>
			new ContainerBuilder().borrowSingletonFrom(firstBorrower, "Logger"),
		).toThrow(
			"Cannot borrow service 'Logger'. The source does not own this singleton.",
		);
	});

	it("rejects a source that was already disposed", () => {
		class Logger {}

		const source = new ContainerBuilder()
			.registerSingleton("Logger", Logger)
			.build();
		source.dispose();

		expect(() =>
			new ContainerBuilder().borrowSingletonFrom(source, "Logger"),
		).toThrow("Cannot access services from a disposed container");
	});

	it("rejects a borrow after the builder was built", () => {
		class Logger {}

		const source = new ContainerBuilder()
			.registerSingleton("Logger", Logger)
			.build();
		const builder = new ContainerBuilder();
		builder.build();

		expect(() => builder.borrowSingletonFrom(source, "Logger")).toThrow(
			expect.objectContaining({ code: "BUILDER_ALREADY_BUILT" }),
		);
	});

	it("rejects a borrow under a key that the builder already registered", () => {
		class Logger {}

		const source = new ContainerBuilder()
			.registerSingleton("Logger", Logger)
			.build();
		const builder = new ContainerBuilder().registerSingleton("Logger", Logger);

		expect(() => builder.borrowSingletonFrom(source, "Logger")).toThrow(
			expect.objectContaining({
				code: "REGISTRATION_CONFLICT",
				serviceKey: "Logger",
			}),
		);
	});

	it("supports interface tokens", () => {
		interface Clock {
			now(): number;
		}

		class SystemClock implements Clock {
			now(): number {
				return Date.now();
			}
		}

		const Clock = interfaceToken<Clock>()("Clock");
		const source = new ContainerBuilder()
			.registerSingletonInterface(Clock, SystemClock)
			.build();
		const borrower = new ContainerBuilder()
			.borrowSingletonFrom(source, Clock)
			.build();

		expect(borrower.get(Clock)).toBe(source.get(Clock));
	});

	it.each([
		"toString",
		"constructor",
		"hasOwnProperty",
		"__proto__",
	])("supports the prototype-colliding key %s", (key) => {
		let disposeCalls = 0;
		class SharedService {
			dispose(): void {
				disposeCalls++;
			}
		}

		const source = new ContainerBuilder()
			.registerSingleton(key as never, SharedService)
			.build();
		const borrower = new ContainerBuilder()
			.borrowSingletonFrom(source, key as never)
			.build();
		const scope = borrower.startScope();

		expect(borrower.get(key as never)).toBe(source.get(key as never));
		expect(scope.get(key as never)).toBe(source.get(key as never));

		scope.dispose();
		borrower.dispose();
		expect(disposeCalls).toBe(0);

		source.dispose();
		expect(disposeCalls).toBe(1);
	});

	it("does not dispose a borrowed value on the synchronous path", () => {
		let disposeCalls = 0;

		class SharedService {
			dispose(): void {
				disposeCalls++;
			}
		}

		const source = new ContainerBuilder()
			.registerSingleton("SharedService", SharedService)
			.build();
		const borrower = new ContainerBuilder()
			.borrowSingletonFrom(source, "SharedService")
			.build();

		borrower.get("SharedService");
		borrower.dispose();
		expect(disposeCalls).toBe(0);

		source.dispose();
		expect(disposeCalls).toBe(1);
	});

	it("does not dispose a borrowed value on the asynchronous path", async () => {
		let disposeCalls = 0;

		class SharedService {
			async [Symbol.asyncDispose](): Promise<void> {
				disposeCalls++;
			}
		}

		const source = new ContainerBuilder()
			.registerSingleton("SharedService", SharedService)
			.build();
		const borrower = new ContainerBuilder()
			.borrowSingletonFrom(source, "SharedService")
			.build();

		borrower.get("SharedService");
		await borrower.disposeAsync();
		expect(disposeCalls).toBe(0);

		await source.disposeAsync();
		expect(disposeCalls).toBe(1);
	});

	it("shares the borrowed value with borrower scopes", () => {
		class SharedService {}

		const source = new ContainerBuilder()
			.registerSingleton("SharedService", SharedService)
			.build();
		const borrower = new ContainerBuilder()
			.borrowSingletonFrom(source, "SharedService")
			.build();
		const firstScope = borrower.startScope();
		const secondScope = borrower.startScope();

		expect(firstScope.get("SharedService")).toBe(source.get("SharedService"));
		expect(secondScope.get("SharedService")).toBe(source.get("SharedService"));

		firstScope.dispose();
		expect(secondScope.get("SharedService")).toBe(source.get("SharedService"));
	});

	it("fails when the source container was disposed", () => {
		class SharedService {}

		const source = new ContainerBuilder()
			.registerSingleton("SharedService", SharedService)
			.build();
		const borrower = new ContainerBuilder()
			.borrowSingletonFrom(source, "SharedService")
			.build();

		source.dispose();

		expect(() => borrower.get("SharedService")).toThrow(
			"Cannot access services from a disposed container",
		);
	});

	it("keeps local dependency order on the synchronous path", () => {
		const events: string[] = [];

		class SharedService {
			dispose(): void {
				events.push("shared");
			}
		}

		class Repository {
			dispose(): void {
				events.push("repository");
			}
		}

		class Service {
			constructor(
				readonly repository: Repository,
				readonly shared: SharedService,
			) {}

			dispose(): void {
				events.push("service");
			}
		}

		const source = new ContainerBuilder()
			.registerSingleton("shared", SharedService)
			.build({ rootScopedServices: "allow" });
		const borrowerBuilder = new ContainerBuilder()
			.borrowSingletonFrom(source, "shared")
			.registerScoped("repository", Repository)
			.registerScoped("service", Service, ["repository", "shared"]);
		expect(borrowerBuilder.validate()).toEqual([]);
		const borrower = borrowerBuilder.build({ rootScopedServices: "allow" });

		borrower.get("service");
		borrower.dispose();
		expect(events).toEqual(["service", "repository"]);

		source.dispose();
		expect(events).toEqual(["service", "repository", "shared"]);
	});

	it("waits for local consumers before async dependency cleanup", async () => {
		const events: string[] = [];
		let finishService!: () => void;
		const serviceGate = new Promise<void>((resolve) => {
			finishService = resolve;
		});

		class SharedService {
			async dispose(): Promise<void> {
				events.push("shared");
			}
		}

		class Repository {
			async dispose(): Promise<void> {
				events.push("repository");
			}
		}

		class Service {
			constructor(
				readonly repository: Repository,
				readonly shared: SharedService,
			) {}

			async dispose(): Promise<void> {
				events.push("service:start");
				await serviceGate;
				events.push("service:end");
			}
		}

		const source = new ContainerBuilder()
			.registerSingleton("shared", SharedService)
			.build({ rootScopedServices: "allow" });
		const borrower = new ContainerBuilder()
			.borrowSingletonFrom(source, "shared")
			.registerScoped("repository", Repository)
			.registerScoped("service", Service, ["repository", "shared"])
			.build({ rootScopedServices: "allow" });

		borrower.get("service");
		const disposal = borrower.disposeAsync();
		await Promise.resolve();
		expect(events).toEqual(["service:start"]);

		finishService();
		await disposal;
		expect(events).toEqual(["service:start", "service:end", "repository"]);

		await source.disposeAsync();
		expect(events).toEqual([
			"service:start",
			"service:end",
			"repository",
			"shared",
		]);
	});
});

describe("a borrower whose disposeAsync() was aborted", () => {
	it("keeps no reference to the source container", async () => {
		const held: unknown[] = [];
		const source = await (async () => {
			const container = new ContainerBuilder()
				.registerSingletonFactory("config", () => ({ region: "eu" }))
				.build();
			const borrower = new ContainerBuilder()
				.borrowSingletonFrom(container, "config")
				.registerSingletonFactory("worker", ["config"], () => ({
					// This cleanup never settles, so the abort abandons the config.
					[Symbol.asyncDispose]: () => new Promise<void>(() => undefined),
				}))
				.build();
			// An open scope of the borrower still holds the borrowed service.
			const scope = borrower.startScope();
			scope.get("config");
			borrower.get("worker");
			const controller = new AbortController();
			const disposal = borrower.disposeAsync({ signal: controller.signal });
			await Promise.resolve();
			controller.abort(new Error("shutdown limit reached"));
			await expect(disposal).rejects.toBeInstanceOf(DisposalError);
			held.push(borrower, scope);
			return new WeakRef(container);
		})();

		expect(await isCollected(source)).toBe(true);
		expect(held).toHaveLength(2);
	});
});
