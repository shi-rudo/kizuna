import { afterEach, describe, expect, it, vi } from "vitest";
import {
	ContainerBuilder,
	ContainerDisposedError,
	type DiagnosticEvent,
	DisposalError,
} from "../src";

const captureError = (action: () => unknown): unknown => {
	try {
		action();
	} catch (error) {
		return error;
	}
	throw new Error("Expected the action to throw");
};

// Lets started cleanup Promises settle.
const settle = (): Promise<void> =>
	new Promise((resolve) => setTimeout(resolve, 0));

const failingAsyncCleanup = (failure: Error) => ({
	async [Symbol.asyncDispose](): Promise<void> {
		throw failure;
	},
});

const recorder = () => {
	const events: DiagnosticEvent[] = [];
	return { events, listener: (event: DiagnosticEvent) => events.push(event) };
};

const eventsWithCode = (
	events: readonly DiagnosticEvent[],
	code: DiagnosticEvent["code"],
): DiagnosticEvent[] => events.filter((event) => event.code === code);

class Logger {}

class Consumer {
	constructor(readonly logger: Logger) {}
}

class Handler {}

class Connection {
	[Symbol.dispose](): void {}
}

class Repository {
	constructor(readonly connection: Connection) {}
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe("UNAWAITED_CLEANUP_FAILED", () => {
	it("reports a failing cleanup of a Promise value that disposeAsync() does not wait for", async () => {
		const failure = new Error("close failed");
		const { events, listener } = recorder();
		let pending: Promise<void> | undefined;
		const container = new ContainerBuilder()
			.registerSingletonFactory("connection", (current) => {
				pending = current.disposeAsync();
				return Promise.resolve(failingAsyncCleanup(failure));
			})
			.build({ diagnostics: { listener } });
		captureError(() => container.get("connection"));
		await pending;

		await settle();

		expect(events).toEqual([
			expect.objectContaining({
				code: "UNAWAITED_CLEANUP_FAILED",
				level: "error",
				serviceKey: "connection",
				lifetime: "singleton",
				operation: "disposeAsync",
				error: failure,
			}),
		]);
	});

	it("reports a later rejection of async cleanup that dispose() cannot wait for", async () => {
		const failure = new Error("flush failed");
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerSingletonFactory("queue", () => failingAsyncCleanup(failure))
			.build({ diagnostics: { listener } });
		container.get("queue");
		captureError(() => container.dispose());

		await settle();

		expect(events).toEqual([
			expect.objectContaining({
				code: "UNAWAITED_CLEANUP_FAILED",
				serviceKey: "queue",
				lifetime: "singleton",
				operation: "dispose",
				error: failure,
			}),
		]);
	});

	it("reports a failure in a scope through the listener of the root container", async () => {
		const failure = new Error("session close failed");
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerScopedFactory("session", () => failingAsyncCleanup(failure))
			.build({ diagnostics: { listener } });
		const scope = container.startScope();
		scope.get("session");
		captureError(() => scope.dispose());

		await settle();

		expect(events).toEqual([
			expect.objectContaining({
				code: "UNAWAITED_CLEANUP_FAILED",
				serviceKey: "session",
				lifetime: "scoped",
			}),
		]);
	});

	it("does not report the rejection of a pending factory Promise as a cleanup failure", async () => {
		const { events, listener } = recorder();
		let rejectConnection: ((error: Error) => void) | undefined;
		const container = new ContainerBuilder()
			.registerSingletonFactory(
				"connection",
				() =>
					new Promise<object>((_, reject) => {
						rejectConnection = reject;
					}),
			)
			.build({ diagnostics: { listener } });
		container.get("connection").catch(() => undefined);
		captureError(() => container.dispose());

		rejectConnection?.(new Error("connect failed"));
		await settle();

		expect(events).toEqual([]);
	});

	it("does not report the rejection of a Promise value that disposeAsync() discarded", async () => {
		const { events, listener } = recorder();
		let pending: Promise<void> | undefined;
		const container = new ContainerBuilder()
			.registerSingletonFactory("connection", (current) => {
				pending = current.disposeAsync();
				return Promise.reject(new Error("connect failed"));
			})
			.build({ diagnostics: { listener } });
		captureError(() => container.get("connection"));
		await pending;

		await settle();

		expect(events).toEqual([]);
	});

	it("does not report a cleanup failure that disposeAsync() already reports", async () => {
		const failure = new Error("close failed");
		const { events, listener } = recorder();
		let pending: Promise<void> | undefined;
		const container = new ContainerBuilder()
			.registerSingletonFactory("resource", (current) => {
				pending = current.disposeAsync();
				return failingAsyncCleanup(failure);
			})
			.build({ diagnostics: { listener } });
		captureError(() => container.get("resource"));
		await pending?.catch(() => undefined);

		await settle();

		expect(events).toEqual([]);
	});

	it("passes a listener error with its event to onListenerError and keeps the disposal result", async () => {
		const listenerFailure = new Error("listener failed");
		const reported: [unknown, DiagnosticEvent][] = [];
		const container = new ContainerBuilder()
			.registerSingletonFactory("queue", () =>
				failingAsyncCleanup(new Error("flush failed")),
			)
			.build({
				diagnostics: {
					listener: () => {
						throw listenerFailure;
					},
					onListenerError: (error, event) => reported.push([error, event]),
				},
			});
		container.get("queue");
		const disposalError = captureError(() => container.dispose());

		await settle();

		expect(disposalError).toBeInstanceOf(DisposalError);
		expect(reported).toEqual([
			[
				listenerFailure,
				expect.objectContaining({ code: "UNAWAITED_CLEANUP_FAILED" }),
			],
		]);
	});
});

/**
 * Returns a value whose `then` is no function on the first read and a function
 * on each later read. The function records each call in `adoptions`.
 */
const laterThenable = (adoptions: unknown[]): unknown => {
	let reads = 0;
	return {
		// biome-ignore lint/suspicious/noThenProperty: the value checks how its result is inspected.
		get then() {
			reads++;
			return reads === 1
				? undefined
				: (resolve: (value: unknown) => void) => {
						adoptions.push(reads);
						resolve(undefined);
					};
		},
	};
};

// Records unhandled rejections until the returned function stops it.
const recordUnhandledRejections = (): (() => unknown[]) => {
	const reasons: unknown[] = [];
	const record = (reason: unknown): void => {
		reasons.push(reason);
	};
	process.on("unhandledRejection", record);
	return () => {
		process.off("unhandledRejection", record);
		return reasons;
	};
};

describe("a container without diagnostics", () => {
	it("leaves no unhandled rejection when a cleanup that dispose() cannot wait for fails", async () => {
		const stopRecording = recordUnhandledRejections();
		const container = new ContainerBuilder()
			.registerSingletonFactory("queue", () =>
				failingAsyncCleanup(new Error("flush failed")),
			)
			.build();
		container.get("queue");
		const error = captureError(() => container.dispose());

		await settle();

		expect(error).toBeInstanceOf(DisposalError);
		expect(stopRecording()).toEqual([]);
	});
});

describe("listener errors", () => {
	it("schedules no error when the listener throws and onListenerError is missing", async () => {
		const scheduled = vi.spyOn(globalThis, "queueMicrotask");
		const container = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.build({
				diagnostics: {
					level: "debug",
					listener: () => {
						throw new Error("logger transport down");
					},
				},
			});

		const logger = container.get("logger");
		await settle();

		expect(logger).toBeInstanceOf(Logger);
		expect(scheduled).not.toHaveBeenCalled();
	});

	it("ignores an error of onListenerError", async () => {
		const scheduled = vi.spyOn(globalThis, "queueMicrotask");
		const handled: unknown[] = [];
		const container = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.build({
				diagnostics: {
					level: "debug",
					listener: () => {
						throw new Error("logger transport down");
					},
					onListenerError: (error) => {
						handled.push(error);
						throw new Error("error handler down");
					},
				},
			});

		const logger = container.get("logger");
		await settle();

		expect(logger).toBeInstanceOf(Logger);
		expect(handled).toHaveLength(2);
		expect(scheduled).not.toHaveBeenCalled();
	});

	it("passes the rejection of an async listener with its event to onListenerError", async () => {
		const failure = new Error("transport rejected");
		const reported: [unknown, DiagnosticEvent][] = [];
		const container = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.build({
				diagnostics: {
					level: "debug",
					listener: async () => {
						throw failure;
					},
					onListenerError: (error, event) => reported.push([error, event]),
				},
			});

		container.get("logger");
		await settle();

		expect(reported).toEqual([
			[failure, expect.objectContaining({ code: "CONTAINER_BUILT" })],
			[failure, expect.objectContaining({ code: "SERVICE_CREATED" })],
		]);
	});

	it("treats a listener result that is no thenable when checked as a plain value", async () => {
		const adoptions: unknown[] = [];
		const reported: unknown[] = [];
		const container = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.build({
				diagnostics: {
					level: "debug",
					listener: () => laterThenable(adoptions),
					onListenerError: (error) => reported.push(error),
				},
			});

		container.get("logger");
		await settle();

		expect({ adoptions, reported }).toEqual({ adoptions: [], reported: [] });
	});

	it("treats an onListenerError result that is no thenable when checked as a plain value", async () => {
		const adoptions: unknown[] = [];
		const container = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.build({
				diagnostics: {
					level: "debug",
					listener: () => {
						throw new Error("logger transport down");
					},
					onListenerError: () => laterThenable(adoptions),
				},
			});

		container.get("logger");
		await settle();

		expect(adoptions).toEqual([]);
	});

	it("leaves no unhandled rejection when an async listener rejects without onListenerError", async () => {
		const stopRecording = recordUnhandledRejections();
		const container = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.build({
				diagnostics: {
					level: "debug",
					listener: async () => {
						throw new Error("transport rejected");
					},
				},
			});

		container.get("logger");
		await settle();

		expect(stopRecording()).toEqual([]);
	});

	it("leaves no unhandled rejection when an async onListenerError rejects", async () => {
		const stopRecording = recordUnhandledRejections();
		const container = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.build({
				diagnostics: {
					level: "debug",
					listener: () => {
						throw new Error("logger transport down");
					},
					onListenerError: async () => {
						throw new Error("error handler rejected");
					},
				},
			});

		container.get("logger");
		await settle();

		expect(stopRecording()).toEqual([]);
	});
});

describe("a class instance as the diagnostics option", () => {
	class Telemetry {
		readonly level = "debug";
		readonly codes: string[] = [];
		readonly failures: unknown[] = [];

		constructor(private readonly failure?: Error) {}

		listener(event: DiagnosticEvent): void {
			this.codes.push(event.code);
			if (this.failure) {
				throw this.failure;
			}
		}

		onListenerError(error: unknown): void {
			this.failures.push(error);
		}
	}

	it("calls the listener as a method of the options object", () => {
		const telemetry = new Telemetry();

		new ContainerBuilder().build({ diagnostics: telemetry });

		expect(telemetry.codes).toEqual(["CONTAINER_BUILT"]);
		expect(telemetry.failures).toEqual([]);
	});

	it("calls onListenerError as a method of the options object", () => {
		const failure = new Error("transport down");
		const telemetry = new Telemetry(failure);

		new ContainerBuilder().build({ diagnostics: telemetry });

		expect(telemetry.failures).toEqual([failure]);
	});

	it("calls functions without the methods of Function.prototype", () => {
		const failure = new Error("transport down");
		const failures: unknown[] = [];
		const listener = () => {
			throw failure;
		};
		const onListenerError = (error: unknown) => void failures.push(error);
		Object.setPrototypeOf(listener, null);
		Object.setPrototypeOf(onListenerError, null);

		new ContainerBuilder().build({
			diagnostics: { listener, level: "debug", onListenerError },
		});

		expect(failures).toEqual([failure]);
	});
});

describe("diagnostic levels", () => {
	it("delivers no debug events at the default level", () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.build({ diagnostics: { listener } });
		container.get("logger");
		container.startScope().dispose();

		container.dispose();

		expect(events).toEqual([]);
	});

	it("delivers error events and no debug events at the warn level", async () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerSingletonFactory("queue", () =>
				failingAsyncCleanup(new Error("flush failed")),
			)
			.build({ diagnostics: { listener, level: "warn" } });
		container.get("queue");
		captureError(() => container.dispose());

		await settle();

		expect(events).toEqual([
			expect.objectContaining({ code: "UNAWAITED_CLEANUP_FAILED" }),
		]);
	});
});

describe("UNDECLARED_DEPENDENCY", () => {
	const undeclared = (
		serviceKey: string,
		lifetime: string,
		dependencyKey: string,
	) => ({
		code: "UNDECLARED_DEPENDENCY",
		level: "warn",
		message: expect.any(String),
		serviceKey,
		lifetime,
		dependencyKey,
	});

	it("reports a key that a factory resolves through its container without declaring it", () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.registerSingletonFactory(
				"consumer",
				(current) => new Consumer(current.get("logger")),
			)
			.build({ diagnostics: { listener } });

		container.get("consumer");

		expect(eventsWithCode(events, "UNDECLARED_DEPENDENCY")).toEqual([
			undeclared("consumer", "singleton", "logger"),
		]);
	});

	it("reports nothing for a declared key, in each form of registration", () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.registerSingleton("constructed", Consumer, ["logger"])
			.registerSingletonFactory(
				"injected",
				["logger"],
				(logger) => new Consumer(logger),
			)
			.registerSingletonFactory(
				"located",
				(current) => new Consumer(current.get("logger")),
				"logger",
			)
			.build({ diagnostics: { listener } });

		container.get("constructed");
		container.get("injected");
		container.get("located");

		expect(eventsWithCode(events, "UNDECLARED_DEPENDENCY")).toEqual([]);
	});

	it("reports each registration and key once, also across scopes", () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.registerScopedFactory(
				"consumer",
				(current) => new Consumer(current.get("logger")),
			)
			.build({ diagnostics: { listener } });
		container.startScope().get("consumer");

		container.startScope().get("consumer");

		expect(eventsWithCode(events, "UNDECLARED_DEPENDENCY")).toEqual([
			undeclared("consumer", "scoped", "logger"),
		]);
	});

	it("reports the lookup of a transient for the transient, not for the consumer that declares it", () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.registerTransientFactory("handler", (current) => {
				current.get("logger");
				return new Handler();
			})
			.registerSingletonFactory("consumer", ["handler"], (handler) => handler)
			.build({ diagnostics: { listener } });

		container.get("consumer");

		expect(eventsWithCode(events, "UNDECLARED_DEPENDENCY")).toEqual([
			undeclared("handler", "transient", "logger"),
		]);
	});

	it("reports a key once when a creation resolves it twice", () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.registerSingletonFactory("consumer", (current) => {
				current.get("logger");
				return new Consumer(current.get("logger"));
			})
			.build({ diagnostics: { listener } });

		container.get("consumer");

		expect(eventsWithCode(events, "UNDECLARED_DEPENDENCY")).toEqual([
			undeclared("consumer", "singleton", "logger"),
		]);
	});

	it("does not report the declared keys of a constructed transient for the consumer that looks it up", () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.registerTransient("handler", Consumer, ["logger"])
			.registerSingletonFactory("owner", (current) => current.get("handler"))
			.build({ diagnostics: { listener } });

		container.get("owner");

		expect(eventsWithCode(events, "UNDECLARED_DEPENDENCY")).toEqual([
			undeclared("owner", "singleton", "handler"),
		]);
	});

	it.each([
		["transient", "registerTransientFactory"],
		["scoped", "registerScopedFactory"],
		["singleton", "registerSingletonFactory"],
	] as const)("does not report the declared keys of a constructed transient for a %s consumer", (lifetime, method) => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.registerTransient("handler", Consumer, ["logger"])
			[method]("owner", (current) => current.get("handler"))
			.build({ diagnostics: { listener } });

		container.startScope().get("owner");

		expect(eventsWithCode(events, "UNDECLARED_DEPENDENCY")).toEqual([
			undeclared("owner", lifetime, "handler"),
		]);
	});

	it("reports a direct lookup of a key that the registration first received through a transient", () => {
		const { events, listener } = recorder();
		let direct = false;
		const container = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.registerTransient("handler", Consumer, ["logger"])
			.registerScopedFactory("owner", (current) =>
				direct ? current.get("logger") : current.get("handler"),
			)
			.build({ diagnostics: { listener } });
		container.startScope().get("owner");
		direct = true;

		container.startScope().get("owner");

		expect(eventsWithCode(events, "UNDECLARED_DEPENDENCY")).toEqual([
			undeclared("owner", "scoped", "handler"),
			undeclared("owner", "scoped", "logger"),
		]);
	});

	it("records every key of a creation before the listener runs, so a listener that disposes the root keeps the cleanup order", () => {
		const order: string[] = [];
		const cleaned = (name: string) => ({
			dispose(): void {
				order.push(name);
			},
		});
		let root: { dispose(): void } | undefined;
		const container = new ContainerBuilder()
			.registerSingletonFactory("first", () => cleaned("first"))
			.registerSingletonFactory("second", () => cleaned("second"))
			.registerSingletonFactory("consumer", (current) => {
				current.get("first");
				current.get("second");
				return cleaned("consumer");
			})
			.build({
				diagnostics: {
					listener: (event) => {
						if (event.code === "UNDECLARED_DEPENDENCY" && order.length === 0) {
							order.push("listener");
							root?.dispose();
						}
					},
				},
			});
		root = container;

		// The root closed during the creation, so the call fails.
		const error = captureError(() => container.get("consumer"));

		expect({ order, error }).toEqual({
			order: ["listener", "consumer", "second", "first"],
			error: expect.any(ContainerDisposedError),
		});
	});

	it("reports the lookup of a transient for the transient, not for a transient that a caller resolves directly", () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.registerTransientFactory("handler", (current) => {
				current.get("logger");
				return new Handler();
			})
			.registerTransientFactory("owner", (current) => current.get("handler"))
			.build({ diagnostics: { listener } });

		container.get("owner");

		expect(eventsWithCode(events, "UNDECLARED_DEPENDENCY")).toEqual([
			undeclared("handler", "transient", "logger"),
			undeclared("owner", "transient", "handler"),
		]);
	});

	it("reports a transient that a caller resolves directly", () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.registerTransientFactory("handler", (current) => {
				current.get("logger");
				return new Handler();
			})
			.build({ diagnostics: { listener } });

		container.get("handler");
		container.get("handler");

		expect(eventsWithCode(events, "UNDECLARED_DEPENDENCY")).toEqual([
			undeclared("handler", "transient", "logger"),
		]);
	});

	it("reports a key that a factory resolves with getAll()", () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.addSingleton("handlers", Handler)
			.addSingleton("handlers", Handler)
			.registerSingletonFactory("consumer", (current) =>
				current.getAll("handlers"),
			)
			.build({ diagnostics: { listener } });

		container.get("consumer");

		expect(eventsWithCode(events, "UNDECLARED_DEPENDENCY")).toEqual([
			undeclared("consumer", "singleton", "handlers"),
		]);
	});

	it("reports nothing for a creation that fails, and reports the next one that succeeds", () => {
		const { events, listener } = recorder();
		let fail = true;
		const container = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.registerSingletonFactory("consumer", (current) => {
				const consumer = new Consumer(current.get("logger"));
				if (fail) {
					throw new Error("not ready");
				}
				return consumer;
			})
			.build({ diagnostics: { listener } });
		captureError(() => container.get("consumer"));
		const afterFailure = eventsWithCode(events, "UNDECLARED_DEPENDENCY");
		fail = false;

		container.get("consumer");

		expect({
			afterFailure,
			events: eventsWithCode(events, "UNDECLARED_DEPENDENCY"),
		}).toEqual({
			afterFailure: [],
			events: [undeclared("consumer", "singleton", "logger")],
		});
	});

	it("reports nothing at the error level", () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.registerSingletonFactory(
				"consumer",
				(current) => new Consumer(current.get("logger")),
			)
			.build({ diagnostics: { listener, level: "error" } });

		container.get("consumer");

		expect(events).toEqual([]);
	});
});

describe("DISPOSABLE_TRANSIENT", () => {
	it("reports a transient value with a cleanup hook and its resolution path", () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerTransient("connection", Connection)
			.registerSingleton("repository", Repository, ["connection"])
			.build({ diagnostics: { listener, level: "warn" } });

		container.get("repository");

		expect(events).toEqual([
			{
				code: "DISPOSABLE_TRANSIENT",
				level: "warn",
				message: expect.any(String),
				serviceKey: "connection",
				container: "root",
				path: ["repository", "connection"],
			},
		]);
	});

	it("reports each key once, also across scopes", () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerTransient("connection", Connection)
			.build({ diagnostics: { listener, level: "warn" } });
		container.get("connection");
		container.startScope().get("connection");

		container.startScope().get("connection");

		expect(events).toHaveLength(1);
	});

	it("reports the scope that resolved the first value", () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerTransient("connection", Connection)
			.build({ diagnostics: { listener, level: "warn" } });

		container.startScope().get("connection");

		expect(events).toEqual([
			expect.objectContaining({ serviceKey: "connection", container: "scope" }),
		]);
	});

	it.each([
		["[Symbol.dispose]", { [Symbol.dispose]() {} }],
		["[Symbol.asyncDispose]", { async [Symbol.asyncDispose]() {} }],
		["dispose()", { dispose() {} }],
		["dispose() on a function value", Object.assign(() => 0, { dispose() {} })],
	])("reports a value whose cleanup hook is %s", (_hook, value) => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerTransientFactory("resource", () => value)
			.build({ diagnostics: { listener, level: "warn" } });

		container.get("resource");

		expect(events).toEqual([
			expect.objectContaining({
				code: "DISPOSABLE_TRANSIENT",
				serviceKey: "resource",
			}),
		]);
	});

	it("reports the value of an earlier getAll() entry when a later entry fails", () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.addTransient("handlers", Connection)
			.addTransientFactory("handlers", (): Connection => {
				throw new Error("handler unavailable");
			})
			.build({ diagnostics: { listener, level: "warn" } });

		captureError(() => container.getAll("handlers"));

		expect(events).toEqual([
			expect.objectContaining({
				code: "DISPOSABLE_TRANSIENT",
				serviceKey: "handlers",
			}),
		]);
	});

	it("delivers DISPOSABLE_TRANSIENT at the debug level", () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerTransient("connection", Connection)
			.build({ diagnostics: { listener, level: "debug" } });

		container.get("connection");

		expect(eventsWithCode(events, "DISPOSABLE_TRANSIENT")).toHaveLength(1);
	});

	it("does not report a transient value without a cleanup hook", () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerTransient("handler", Handler)
			.build({ diagnostics: { listener, level: "warn" } });

		container.get("handler");

		expect(events).toEqual([]);
	});

	it("does not report singleton and scoped values with a cleanup hook", () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerSingleton("pool", Connection)
			.registerScoped("session", Connection)
			.build({ diagnostics: { listener, level: "warn" } });
		container.get("pool");

		container.startScope().get("session");

		expect(events).toEqual([]);
	});

	it("does not report the value of a transient Promise", async () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerTransientFactory("connection", async () => new Connection())
			.build({ diagnostics: { listener, level: "warn" } });
		await container.get("connection");

		await settle();

		expect(events).toEqual([]);
	});

	it("delivers DISPOSABLE_TRANSIENT at the default level", () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerTransient("connection", Connection)
			.build({ diagnostics: { listener } });

		container.get("connection");

		expect(eventsWithCode(events, "DISPOSABLE_TRANSIENT")).toHaveLength(1);
	});

	it("delivers no DISPOSABLE_TRANSIENT at the error level", () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerTransient("connection", Connection)
			.build({ diagnostics: { listener, level: "error" } });

		container.get("connection");

		expect(events).toEqual([]);
	});

	it("resolves a value whose cleanup hook lookup throws, without an event", () => {
		const { events, listener } = recorder();
		const guarded = new Proxy(
			{},
			{
				get() {
					throw new Error("access denied");
				},
			},
		);
		const container = new ContainerBuilder()
			.registerTransientFactory("guarded", () => guarded)
			.build({ diagnostics: { listener, level: "warn" } });

		const resolved = container.get("guarded");

		expect(resolved).toBe(guarded);
		expect(events).toEqual([]);
	});
});

describe("debug events", () => {
	it("reports CONTAINER_BUILT with the registration counts and the validation mode", () => {
		const { events, listener } = recorder();

		new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.addSingleton("handlers", Handler)
			.addSingleton("handlers", Handler)
			.build({
				validation: "deferred",
				diagnostics: { listener, level: "debug" },
			});

		expect(events).toEqual([
			expect.objectContaining({
				code: "CONTAINER_BUILT",
				level: "debug",
				keyCount: 2,
				registrationCount: 3,
				validation: "deferred",
			}),
		]);
	});

	it("reports SCOPE_STARTED for each scope", () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerScoped("logger", Logger)
			.build({ diagnostics: { listener, level: "debug" } });
		container.startScope();

		container.startScope();

		expect(eventsWithCode(events, "SCOPE_STARTED")).toEqual([
			expect.objectContaining({ level: "debug" }),
			expect.objectContaining({ level: "debug" }),
		]);
	});

	it("reports CONTAINER_DISPOSED for a scope and the root with the disposal mode", async () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerScoped("logger", Logger)
			.build({ diagnostics: { listener, level: "debug" } });
		container.startScope().dispose();

		await container.disposeAsync();

		expect(eventsWithCode(events, "CONTAINER_DISPOSED")).toEqual([
			expect.objectContaining({
				level: "debug",
				container: "scope",
				mode: "sync",
				failureCount: 0,
			}),
			expect.objectContaining({
				container: "root",
				mode: "async",
				failureCount: 0,
			}),
		]);
	});

	it("reports CONTAINER_DISPOSED with the failure count when disposal fails", () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerSingletonFactory("resource", () => ({
				dispose() {
					throw new Error("close failed");
				},
			}))
			.build({ diagnostics: { listener, level: "debug" } });
		container.get("resource");

		captureError(() => container.dispose());

		expect(eventsWithCode(events, "CONTAINER_DISPOSED")).toEqual([
			expect.objectContaining({ container: "root", failureCount: 1 }),
		]);
	});

	it("reports SERVICE_CREATED once for a singleton and nothing for a cache hit", () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.build({ diagnostics: { listener, level: "debug" } });
		container.get("logger");

		container.get("logger");

		expect(eventsWithCode(events, "SERVICE_CREATED")).toEqual([
			expect.objectContaining({
				level: "debug",
				serviceKey: "logger",
				lifetime: "singleton",
				container: "root",
				path: ["logger"],
			}),
		]);
	});

	it("reports SERVICE_CREATED for each transient value", () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerTransient("handler", Handler)
			.build({ diagnostics: { listener, level: "debug" } });
		container.get("handler");

		container.get("handler");

		expect(eventsWithCode(events, "SERVICE_CREATED")).toHaveLength(2);
	});

	it("reports the resolution path of a created dependency", () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.registerSingleton("consumer", Consumer, ["logger"])
			.build({ diagnostics: { listener, level: "debug" } });

		container.get("consumer");

		expect(eventsWithCode(events, "SERVICE_CREATED")).toEqual([
			expect.objectContaining({
				serviceKey: "logger",
				path: ["consumer", "logger"],
			}),
			expect.objectContaining({ serviceKey: "consumer", path: ["consumer"] }),
		]);
	});

	it("starts the path of a singleton that a scoped member of a key with a singleton resolves at the singleton", () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.addSingletonFactory("handlers", () => ({}))
			.addScopedFactory("handlers", (c) => ({ logger: c.get("logger") }))
			.build({ diagnostics: { listener, level: "debug" } });

		container.startScope().getAll("handlers");

		expect(
			eventsWithCode(events, "SERVICE_CREATED").filter(
				(event) => event.serviceKey === "logger",
			),
		).toEqual([expect.objectContaining({ path: ["logger"] })]);
	});

	it("reports SERVICE_CREATED in the scope that resolved the value", () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerScoped("logger", Logger)
			.build({ diagnostics: { listener, level: "debug" } });

		container.startScope().get("logger");

		expect(eventsWithCode(events, "SERVICE_CREATED")).toEqual([
			expect.objectContaining({ serviceKey: "logger", container: "scope" }),
		]);
	});

	it("does not report SERVICE_CREATED when the factory throws", () => {
		const { events, listener } = recorder();
		const container = new ContainerBuilder()
			.registerSingletonFactory("broken", (): Logger => {
				throw new Error("factory failed");
			})
			.build({ diagnostics: { listener, level: "debug" } });

		captureError(() => container.get("broken"));

		expect(eventsWithCode(events, "SERVICE_CREATED")).toEqual([]);
	});
});
