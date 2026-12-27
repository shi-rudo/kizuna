import { describe, expect, it } from "vitest";
import {
	BuilderAlreadyBuiltError,
	CaptiveDependencyError,
	CircularDependencyError,
	ContainerBuilder,
	ContainerDisposedError,
	DisposalError,
	InvalidBuildOptionsError,
	InvalidRegistrationError,
	InvalidServiceKeyError,
	RegistrationConflictError,
	RegistrationKindError,
	ServiceNotRegisteredError,
	ServiceResolutionError,
	SingletonBorrowError,
} from "../src";

class Logger {}
class Plugin {}

const captureError = (action: () => unknown): unknown => {
	try {
		action();
	} catch (error) {
		return error;
	}
	throw new Error("Expected the action to throw");
};

type Untyped = {
	get(key: unknown): unknown;
	getAll(key: unknown): unknown;
};

const untyped = (container: unknown): Untyped => container as Untyped;

describe("resolution error contracts", () => {
	it("reports an unregistered key with SERVICE_NOT_REGISTERED", () => {
		const container = new ContainerBuilder().build();

		const error = captureError(() => untyped(container).get("missing"));

		expect(error).toBeInstanceOf(ServiceNotRegisteredError);
		expect(error).toMatchObject({
			code: "SERVICE_NOT_REGISTERED",
			name: "ServiceNotRegisteredError",
			serviceKey: "missing",
		});
	});

	it("reports an unregistered getAll() key with SERVICE_NOT_REGISTERED", () => {
		const container = new ContainerBuilder().build();

		const error = captureError(() => untyped(container).getAll("missing"));

		expect(error).toBeInstanceOf(ServiceNotRegisteredError);
		expect(error).toMatchObject({
			code: "SERVICE_NOT_REGISTERED",
			serviceKey: "missing",
		});
	});

	it("reports get() on a multi-registration key with REGISTRATION_KIND_MISMATCH", () => {
		const container = new ContainerBuilder()
			.addSingleton("plugins", Plugin)
			.build();

		const error = captureError(() => untyped(container).get("plugins"));

		expect(error).toBeInstanceOf(RegistrationKindError);
		expect(error).toMatchObject({
			code: "REGISTRATION_KIND_MISMATCH",
			name: "RegistrationKindError",
			serviceKey: "plugins",
			registrationKind: "multi",
		});
	});

	it("reports getAll() on a single registration with REGISTRATION_KIND_MISMATCH", () => {
		const container = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.build();

		const error = captureError(() => untyped(container).getAll("logger"));

		expect(error).toBeInstanceOf(RegistrationKindError);
		expect(error).toMatchObject({
			code: "REGISTRATION_KIND_MISMATCH",
			serviceKey: "logger",
			registrationKind: "single",
		});
	});

	it("wraps a failing factory once with SERVICE_RESOLUTION_FAILED", () => {
		const failure = new RangeError("factory failed");
		const container = new ContainerBuilder()
			.registerSingletonFactory("broken", () => {
				throw failure;
			})
			.build();

		const error = captureError(() => container.get("broken"));

		expect(error).toBeInstanceOf(ServiceResolutionError);
		expect(error).toMatchObject({
			code: "SERVICE_RESOLUTION_FAILED",
			name: "ServiceResolutionError",
			serviceKey: "broken",
		});
		expect((error as ServiceResolutionError).cause).toBe(failure);
	});

	it("wraps a failing multi-registration entry once with SERVICE_RESOLUTION_FAILED", () => {
		const failure = new RangeError("entry failed");
		const container = new ContainerBuilder()
			.addTransientFactory("plugins", () => {
				throw failure;
			})
			.build();

		const error = captureError(() => container.getAll("plugins"));

		expect(error).toBeInstanceOf(ServiceResolutionError);
		expect(error).toMatchObject({
			code: "SERVICE_RESOLUTION_FAILED",
			serviceKey: "plugins",
		});
		expect((error as ServiceResolutionError).cause).toBe(failure);
	});

	it("keeps the failing dependency as the cause of the requested service", () => {
		class Consumer {
			constructor(readonly logger: Logger) {}
		}
		const container = new ContainerBuilder()
			.registerSingleton("consumer", Consumer, ["logger" as never])
			.build({ validation: "deferred" });

		const error = captureError(() => container.get("consumer"));

		expect(error).toBeInstanceOf(ServiceResolutionError);
		expect(error).toMatchObject({ serviceKey: "consumer" });
		expect((error as ServiceResolutionError).cause).toBeInstanceOf(
			ServiceNotRegisteredError,
		);
		expect((error as ServiceResolutionError).cause).toMatchObject({
			serviceKey: "logger",
		});
	});

	it("reports access to a disposed container with CONTAINER_DISPOSED", () => {
		const container = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.build();
		container.dispose();

		const error = captureError(() => container.get("logger"));

		expect(error).toBeInstanceOf(ContainerDisposedError);
		expect(error).toMatchObject({
			code: "CONTAINER_DISPOSED",
			name: "ContainerDisposedError",
		});
	});

	it("wraps a singleton of a disposed root container for a live scope", () => {
		const container = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.build();
		const scope = container.startScope();
		container.dispose();

		const error = captureError(() => scope.get("logger"));

		expect(error).toBeInstanceOf(ServiceResolutionError);
		expect(error).toMatchObject({ serviceKey: "logger" });
		expect((error as ServiceResolutionError).cause).toBeInstanceOf(
			ContainerDisposedError,
		);
	});

	it("keeps a code on circular dependency errors", () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory(
				"a",
				(current) => untyped(current).get("a"),
				"a" as never,
			)
			.build({ validation: "deferred" });

		const error = captureError(() => container.get("a"));

		expect(error).toBeInstanceOf(CircularDependencyError);
		expect(error).toMatchObject({
			code: "CIRCULAR_DEPENDENCY",
			name: "CircularDependencyError",
			path: ["a", "a"],
		});
	});

	it("reports a scoped service that a singleton resolves with CAPTIVE_DEPENDENCY", () => {
		const container = new ContainerBuilder()
			.registerScoped("context", Logger)
			.registerSingletonFactory("consumer", ["context"], (context) => context)
			.build({ validation: "deferred" });

		const error = captureError(() => container.startScope().get("consumer"));

		expect(error).toBeInstanceOf(CaptiveDependencyError);
		expect(error).toMatchObject({
			code: "CAPTIVE_DEPENDENCY",
			name: "CaptiveDependencyError",
			path: ["consumer", "context"],
		});
	});

	it("keeps a code on disposal errors", () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("resource", () => ({
				dispose() {
					throw new Error("cleanup failed");
				},
			}))
			.build();
		container.get("resource");

		const error = captureError(() => container.dispose());

		expect(error).toBeInstanceOf(DisposalError);
		expect(error).toMatchObject({ code: "DISPOSAL_FAILED" });
	});

	it("keeps no service context in a DisposalError created without failures", () => {
		const failure = new Error("cleanup failed");

		const error = new DisposalError([failure]);

		expect(error).toMatchObject({
			code: "DISPOSAL_FAILED",
			name: "DisposalError",
			errors: [failure],
			failures: [],
		});
	});
});

describe("registration error contracts", () => {
	it("reports a repeated register*() key with REGISTRATION_CONFLICT", () => {
		const builder = new ContainerBuilder().registerSingleton("logger", Logger);

		const error = captureError(() =>
			builder.registerSingleton("logger" as never, Logger),
		);

		expect(error).toBeInstanceOf(RegistrationConflictError);
		expect(error).toMatchObject({
			code: "REGISTRATION_CONFLICT",
			name: "RegistrationConflictError",
			serviceKey: "logger",
			existingKind: "single",
			requestedKind: "single",
		});
	});

	it("reports add*() on a register*() key with REGISTRATION_CONFLICT", () => {
		const builder = new ContainerBuilder().registerSingleton("logger", Logger);

		const error = captureError(() =>
			builder.addSingleton("logger" as never, Logger),
		);

		expect(error).toBeInstanceOf(RegistrationConflictError);
		expect(error).toMatchObject({
			serviceKey: "logger",
			existingKind: "single",
			requestedKind: "multi",
		});
	});

	it("reports register*() on an add*() key with REGISTRATION_CONFLICT", () => {
		const builder = new ContainerBuilder().addSingleton("plugins", Plugin);

		const error = captureError(() =>
			builder.registerSingleton("plugins" as never, Plugin),
		);

		expect(error).toBeInstanceOf(RegistrationConflictError);
		expect(error).toMatchObject({
			serviceKey: "plugins",
			existingKind: "multi",
			requestedKind: "single",
		});
	});

	it("reports registration after build() with BUILDER_ALREADY_BUILT", () => {
		const builder = new ContainerBuilder();
		builder.build();

		const error = captureError(() =>
			builder.registerSingleton("logger", Logger),
		);

		expect(error).toBeInstanceOf(BuilderAlreadyBuiltError);
		expect(error).toMatchObject({
			code: "BUILDER_ALREADY_BUILT",
			name: "BuilderAlreadyBuiltError",
		});
	});

	it("reports an empty registration key with INVALID_SERVICE_KEY", () => {
		const error = captureError(() =>
			new ContainerBuilder().registerSingleton("" as never, Logger),
		);

		expect(error).toBeInstanceOf(InvalidServiceKeyError);
		expect(error).toBeInstanceOf(TypeError);
		expect(error).toMatchObject({
			code: "INVALID_SERVICE_KEY",
			name: "InvalidServiceKeyError",
			serviceKey: "",
		});
	});

	it("reports an empty dependency key with INVALID_SERVICE_KEY", () => {
		class Consumer {
			constructor(readonly logger: Logger) {}
		}

		const error = captureError(() =>
			new ContainerBuilder()
				.registerSingleton("logger", Logger)
				.registerSingleton("consumer", Consumer, ["" as never]),
		);

		expect(error).toBeInstanceOf(InvalidServiceKeyError);
		expect(error).toBeInstanceOf(TypeError);
		expect(error).toMatchObject({
			code: "INVALID_SERVICE_KEY",
			serviceKey: "",
		});
	});

	// Plain JavaScript callers can pass any value. A cast stands in for them.
	const untypedBuilder = () =>
		new ContainerBuilder() as unknown as Record<
			string,
			(...args: unknown[]) => unknown
		>;

	it("reports a factory that is not a function with INVALID_REGISTRATION", () => {
		const error = captureError(() =>
			untypedBuilder().registerSingletonFactory("service", "not a factory"),
		);

		expect(error).toBeInstanceOf(InvalidRegistrationError);
		expect(error).toBeInstanceOf(TypeError);
		expect(error).toMatchObject({
			code: "INVALID_REGISTRATION",
			name: "InvalidRegistrationError",
			serviceKey: "service",
		});
	});

	it("reports a missing factory with INVALID_REGISTRATION", () => {
		const error = captureError(() =>
			untypedBuilder().registerScopedFactory("service"),
		);

		expect(error).toMatchObject({
			code: "INVALID_REGISTRATION",
			serviceKey: "service",
		});
	});

	it("reports a key after a factory with a key array with INVALID_REGISTRATION", () => {
		const error = captureError(() =>
			untypedBuilder().addTransientFactory("service", ["a"], () => ({}), "b"),
		);

		expect(error).toMatchObject({
			code: "INVALID_REGISTRATION",
			serviceKey: "service",
		});
	});

	it("reports a value after a key array that is not a function with INVALID_REGISTRATION", () => {
		const error = captureError(() =>
			untypedBuilder().registerSingletonFactory("service", ["a"], "b"),
		);

		expect(error).toMatchObject({
			code: "INVALID_REGISTRATION",
			serviceKey: "service",
		});
	});

	it("reports a key array without a factory with INVALID_REGISTRATION", () => {
		const error = captureError(() =>
			untypedBuilder().registerSingletonFactory("service", ["a"]),
		);

		expect(error).toMatchObject({
			code: "INVALID_REGISTRATION",
			serviceKey: "service",
		});
	});

	it("reports a constructor registration without a class with INVALID_REGISTRATION", () => {
		const error = captureError(() =>
			untypedBuilder().registerSingleton("service", undefined),
		);

		expect(error).toMatchObject({
			code: "INVALID_REGISTRATION",
			serviceKey: "service",
		});
	});

	it("reports an invalid key before an invalid factory", () => {
		const numberKey = captureError(() =>
			untypedBuilder().registerSingletonFactory(42, "oops"),
		);
		const symbolKey = captureError(() =>
			untypedBuilder().addScopedFactory(Symbol("key"), {}),
		);

		expect(numberKey).toMatchObject({
			code: "INVALID_SERVICE_KEY",
			serviceKey: 42,
		});
		expect(symbolKey).toMatchObject({ code: "INVALID_SERVICE_KEY" });
	});

	it("reports a repeated key before an invalid factory", () => {
		const builder = untypedBuilder();
		builder.registerSingletonFactory("service", () => ({}));

		const error = captureError(() =>
			builder.registerSingletonFactory("service", "oops"),
		);

		expect(error).toMatchObject({ code: "REGISTRATION_CONFLICT" });
	});

	it("reports a resolution key that is not a string with INVALID_SERVICE_KEY", () => {
		const container = new ContainerBuilder().build();
		const key = Symbol("not-a-key");

		const error = captureError(() => untyped(container).get(key));

		expect(error).toBeInstanceOf(InvalidServiceKeyError);
		expect(error).toBeInstanceOf(TypeError);
		expect(error).toMatchObject({
			code: "INVALID_SERVICE_KEY",
			serviceKey: key,
		});
	});
});

describe("build option error contracts", () => {
	const buildWith = (options: unknown): unknown => {
		const builder = new ContainerBuilder();
		return (builder.build as (options: unknown) => unknown).call(
			builder,
			options,
		);
	};

	it("reports an unknown validation mode with INVALID_BUILD_OPTIONS", () => {
		const error = captureError(() => buildWith({ validation: "none" }));

		expect(error).toMatchObject({
			code: "INVALID_BUILD_OPTIONS",
			name: "InvalidBuildOptionsError",
			option: "validation",
			value: "none",
		});
		expect(error).toBeInstanceOf(InvalidBuildOptionsError);
	});

	it("reports an option that does not exist with INVALID_BUILD_OPTIONS", () => {
		const error = captureError(() =>
			buildWith({ validation: "eager", validaton: "deferred" }),
		);

		expect(error).toBeInstanceOf(InvalidBuildOptionsError);
		expect(error).toMatchObject({
			code: "INVALID_BUILD_OPTIONS",
			option: "validaton",
			value: "deferred",
			message:
				"Unknown build option 'validaton'. It must be 'validation' or 'diagnostics' or 'maxAsyncDisposalConcurrency' or 'rootScopedServices'.",
		});
	});

	it("accepts all build options together", () => {
		expect(() =>
			buildWith({
				validation: "eager",
				diagnostics: { listener: () => undefined },
				maxAsyncDisposalConcurrency: 2,
				rootScopedServices: "reject",
			}),
		).not.toThrow();
	});

	it("accepts other members on the diagnostics object, which can be a logger", () => {
		const logger = {
			events: [] as unknown[],
			listener(event: unknown) {
				this.events.push(event);
			},
		};

		expect(() => buildWith({ diagnostics: logger })).not.toThrow();
	});

	it("reports a diagnostics listener that is not a function with INVALID_BUILD_OPTIONS", () => {
		const error = captureError(() =>
			buildWith({ diagnostics: { listner: () => undefined } }),
		);

		expect(error).toMatchObject({
			code: "INVALID_BUILD_OPTIONS",
			option: "diagnostics.listener",
		});
	});

	it("reports an onListenerError that is not a function with INVALID_BUILD_OPTIONS", () => {
		const error = captureError(() =>
			buildWith({
				diagnostics: { listener: () => undefined, onListenerError: "log" },
			}),
		);

		expect(error).toMatchObject({
			code: "INVALID_BUILD_OPTIONS",
			option: "diagnostics.onListenerError",
		});
	});

	it("reports an unknown diagnostics level with INVALID_BUILD_OPTIONS", () => {
		const error = captureError(() =>
			buildWith({ diagnostics: { listener: () => undefined, level: "info" } }),
		);

		expect(error).toMatchObject({
			code: "INVALID_BUILD_OPTIONS",
			option: "diagnostics.level",
		});
	});

	it("reports build options that are not an object with INVALID_BUILD_OPTIONS", () => {
		const error = captureError(() => buildWith(null));

		expect(error).toMatchObject({
			code: "INVALID_BUILD_OPTIONS",
			option: "options",
		});
	});

	it("reports build options that are an array with INVALID_BUILD_OPTIONS", () => {
		const error = captureError(() => buildWith(["deferred"]));

		expect(error).toMatchObject({
			code: "INVALID_BUILD_OPTIONS",
			option: "options",
		});
	});

	it("reports diagnostics that are an array with INVALID_BUILD_OPTIONS", () => {
		const error = captureError(() => buildWith({ diagnostics: [] }));

		expect(error).toMatchObject({
			code: "INVALID_BUILD_OPTIONS",
			option: "diagnostics",
		});
	});

	it("reports a null validation mode with INVALID_BUILD_OPTIONS", () => {
		const error = captureError(() => buildWith({ validation: null }));

		expect(error).toMatchObject({
			code: "INVALID_BUILD_OPTIONS",
			option: "validation",
		});
	});

	it("reports diagnostics that are not an object with INVALID_BUILD_OPTIONS", () => {
		const error = captureError(() => buildWith({ diagnostics: null }));

		expect(error).toMatchObject({
			code: "INVALID_BUILD_OPTIONS",
			option: "diagnostics",
		});
	});

	it.each([
		0,
		-1,
		1.5,
		Number.NaN,
		Number.POSITIVE_INFINITY,
		"16",
		null,
	])("reports the async disposal limit %s with INVALID_BUILD_OPTIONS", (value) => {
		const error = captureError(() =>
			buildWith({ maxAsyncDisposalConcurrency: value }),
		);

		expect(error).toMatchObject({
			code: "INVALID_BUILD_OPTIONS",
			option: "maxAsyncDisposalConcurrency",
			value,
		});
	});

	it("reports a null diagnostics level with INVALID_BUILD_OPTIONS", () => {
		const error = captureError(() =>
			buildWith({ diagnostics: { listener: () => undefined, level: null } }),
		);

		expect(error).toMatchObject({
			code: "INVALID_BUILD_OPTIONS",
			option: "diagnostics.level",
		});
	});
});

describe("singleton borrowing error contracts", () => {
	const borrow = (source: unknown, key: string): unknown =>
		captureError(() =>
			new ContainerBuilder().borrowSingletonFrom(source as never, key as never),
		);

	const expectBorrowError = (error: unknown, key: string, reason: string) => {
		expect(error).toBeInstanceOf(SingletonBorrowError);
		expect(error).toMatchObject({
			code: "SINGLETON_BORROW_FAILED",
			name: "SingletonBorrowError",
			serviceKey: key,
			reason,
		});
	};

	it("reports a scoped source registration as NOT_SINGLETON", () => {
		const source = new ContainerBuilder()
			.registerScoped("logger", Logger)
			.build();

		expectBorrowError(borrow(source, "logger"), "logger", "NOT_SINGLETON");
	});

	it("reports a multi-registration source key as MULTI_REGISTRATION", () => {
		const source = new ContainerBuilder()
			.addSingleton("plugins", Plugin)
			.build();

		expectBorrowError(
			borrow(source, "plugins"),
			"plugins",
			"MULTI_REGISTRATION",
		);
	});

	it("reports a missing source key as NOT_REGISTERED", () => {
		const source = new ContainerBuilder().build();

		expectBorrowError(borrow(source, "missing"), "missing", "NOT_REGISTERED");
	});

	it("reports a scope as the source as SOURCE_IS_SCOPE", () => {
		const owner = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.build();

		expectBorrowError(
			borrow(owner.startScope(), "logger"),
			"logger",
			"SOURCE_IS_SCOPE",
		);
	});

	it("reports a borrowed source registration as NOT_OWNED", () => {
		const owner = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.build();
		const firstBorrower = new ContainerBuilder()
			.borrowSingletonFrom(owner, "logger")
			.build();

		expectBorrowError(borrow(firstBorrower, "logger"), "logger", "NOT_OWNED");
	});

	it("reports an object that is not a Kizuna container as INCOMPATIBLE_SOURCE", () => {
		expectBorrowError(borrow({}, "logger"), "logger", "INCOMPATIBLE_SOURCE");
	});

	it("reports a malformed borrow capability as INVALID_REFERENCE", () => {
		const source = {
			[Symbol.for("@shirudo/kizuna.borrowable-source.v1")]() {
				return {};
			},
		};

		expectBorrowError(borrow(source, "logger"), "logger", "INVALID_REFERENCE");
	});
});

describe("options of a method with one option", () => {
	const scopeMessage =
		"The options of startScope() must be an object with no other key than 'values'.";
	const disposalMessage =
		"The options of disposeAsync() must be an object with no other key than 'signal'.";
	const wrongOptions = [5, null, [], { valeus: {} }, { sginal: undefined }];

	it.each(
		wrongOptions,
	)("startScope() and runInScope() reject %j", async (options) => {
		const container = untyped(new ContainerBuilder().build());
		let ran = false;

		expect(() => container.startScope(options)).toThrow(
			new TypeError(scopeMessage),
		);
		await expect(
			container.runInScope(() => {
				ran = true;
			}, options),
		).rejects.toThrow(new TypeError(scopeMessage));
		expect(ran).toBe(false);
	});

	it.each(
		wrongOptions,
	)("disposeAsync() rejects %j and stays open", async (options) => {
		let cleanups = 0;
		const container = new ContainerBuilder()
			.registerSingletonFactory("logger", () => ({
				dispose() {
					cleanups++;
				},
			}))
			.build();
		container.get("logger");

		await expect(untyped(container).disposeAsync(options)).rejects.toThrow(
			new TypeError(disposalMessage),
		);
		expect(cleanups).toBe(0);

		await container.disposeAsync();
		expect(cleanups).toBe(1);
	});

	it("accepts no options, undefined, and an empty object", async () => {
		const container = untyped(new ContainerBuilder().build());

		for (const options of [[], [undefined], [{}]]) {
			expect(() => container.startScope(...options)).not.toThrow();
		}
		await expect(container.disposeAsync({})).resolves.toBeUndefined();
	});
});
