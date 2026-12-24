import { expectTypeOf, test } from "vitest";
import { ContainerBuilder, interfaceToken } from "../src";

class Logger {
	readonly kind = "logger" as const;
}

class Config {
	readonly kind = "config" as const;
}

class Handler {
	readonly kind = "handler" as const;
}

const builder = new ContainerBuilder()
	.registerSingleton("logger", Logger)
	.registerSingleton("config", Config)
	.registerSingletonFactory("settings", async () => ({ url: "db://" }))
	.addSingleton("handlers", Handler);

test("the factory parameters follow the keys", () => {
	const container = builder
		.registerSingletonFactory(
			"singleton",
			["logger", "config"],
			(logger, config) => {
				expectTypeOf(logger).toEqualTypeOf<Logger>();
				expectTypeOf(config).toEqualTypeOf<Config>();
				return { logger, config };
			},
		)
		.registerScopedFactory("scoped", ["handlers"], (handlers) => {
			expectTypeOf(handlers).toEqualTypeOf<Handler[]>();
			return handlers.length;
		})
		.registerTransientFactory("transient", ["settings"], (settings) => {
			expectTypeOf(settings).toEqualTypeOf<Promise<{ url: string }>>();
			return settings;
		})
		.registerSingletonFactory("asyncValue", ["logger"], async (logger) => ({
			logger,
		}))
		.registerScopedFactory("empty", [], (...values) => {
			expectTypeOf(values).toEqualTypeOf<[]>();
			return 0;
		})
		.build();

	expectTypeOf(container.get("singleton")).toEqualTypeOf<{
		logger: Logger;
		config: Config;
	}>();
	expectTypeOf(container.get("scoped")).toEqualTypeOf<number>();
	expectTypeOf(container.get("transient")).toEqualTypeOf<
		Promise<{ url: string }>
	>();
	expectTypeOf(container.get("asyncValue")).toEqualTypeOf<
		Promise<{ logger: Logger }>
	>();
	expectTypeOf(container.get("empty")).toEqualTypeOf<number>();
});

test("multi-registration factories use the same parameter types", () => {
	const container = builder
		.addSingletonFactory("views", ["logger"], (logger) => logger.kind)
		.addScopedFactory("views", ["config"], (config) => config.kind)
		.addTransientFactory("views", ["handlers"], (handlers) => {
			expectTypeOf(handlers).toEqualTypeOf<Handler[]>();
			return "handler" as const;
		})
		.build();

	expectTypeOf(container.getAll("views")).toEqualTypeOf<
		("logger" | "config" | "handler")[]
	>();
});

test("a key array that a variable holds keeps its tuple type", () => {
	const keys = ["logger", "config"] as const;

	builder.registerSingletonFactory("fromVariable", keys, (logger, config) => {
		expectTypeOf(logger).toEqualTypeOf<Logger>();
		expectTypeOf(config).toEqualTypeOf<Config>();
		return 0;
	});
});

test("a key array without a fixed length gives values that can be absent", () => {
	const labelBuilder = builder.registerSingletonFactory("label", () => "label");
	const keys: "label"[] = [];

	const container = labelBuilder
		.registerSingletonFactory("singleton", keys, (value) => {
			expectTypeOf(value).toEqualTypeOf<string | undefined>();
			return value;
		})
		.registerScopedFactory("scoped", keys, (value) => value)
		.registerTransientFactory("transient", keys, (value) => value)
		.addSingletonFactory("group", keys, (value) => value)
		.addScopedFactory("group", keys, (value) => value)
		.addTransientFactory("group", keys, (value) => value)
		.build();

	expectTypeOf(container.get("singleton")).toEqualTypeOf<string | undefined>();
	expectTypeOf(container.get("scoped")).toEqualTypeOf<string | undefined>();
	expectTypeOf(container.get("transient")).toEqualTypeOf<string | undefined>();
	expectTypeOf(container.getAll("group")).toEqualTypeOf<
		(string | undefined)[]
	>();

	// @ts-expect-error The value of an empty key array is undefined.
	const result: string = container.get("singleton");
	void result;

	labelBuilder.registerSingletonFactory("rest", keys, (...values) => {
		expectTypeOf(values).toEqualTypeOf<(string | undefined)[]>();
		return values.length;
	});
	const readonlyKeys: readonly "label"[] = keys;
	labelBuilder.registerSingletonFactory("readonly", readonlyKeys, (value) => {
		expectTypeOf(value).toEqualTypeOf<string | undefined>();
		return 0;
	});

	// A fixed element before the rest is always present.
	const mixed: readonly ["logger", ..."label"[]] = ["logger"];
	labelBuilder.registerSingletonFactory("mixed", mixed, (logger, label) => {
		expectTypeOf(logger).toEqualTypeOf<Logger>();
		expectTypeOf(label).toEqualTypeOf<string | undefined>();
		return 0;
	});
});

test("a key array without a fixed length rejects a value that must be present", () => {
	const labelBuilder = builder.registerSingletonFactory("label", () => "label");
	const keys: "label"[] = [];

	labelBuilder
		.registerSingletonFactory(
			"singleton",
			keys,
			// @ts-expect-error The value can be absent.
			(value) => value.length,
		)
		.registerScopedFactory(
			"scoped",
			keys,
			// @ts-expect-error The value can be absent.
			(value) => value.length,
		)
		.registerTransientFactory(
			"transient",
			keys,
			// @ts-expect-error The value can be absent.
			(value) => value.length,
		)
		.addSingletonFactory(
			"group",
			keys,
			// @ts-expect-error The value can be absent.
			(value) => value.length,
		)
		.addScopedFactory(
			"group",
			keys,
			// @ts-expect-error The value can be absent.
			(value) => value.length,
		)
		.addTransientFactory(
			"group",
			keys,
			// @ts-expect-error The value can be absent.
			(value) => value.length,
		);

	labelBuilder.registerSingletonFactory(
		"annotated",
		// @ts-expect-error A parameter type without undefined does not compile.
		keys,
		(value: string) => value,
	);
	labelBuilder.addTransientFactory(
		"annotatedGroup",
		// @ts-expect-error A parameter type without undefined does not compile.
		keys,
		(value: string) => value,
	);
});

test("wrong keys and wrong parameter types do not compile", () => {
	// @ts-expect-error An unknown key does not compile.
	builder.registerSingletonFactory("unknown", ["missing"], () => 0);
	builder.registerScopedFactory(
		"unknownScoped",
		// @ts-expect-error Scoped factories reject an unknown key.
		["logger", "missing"],
		() => 0,
	);
	// @ts-expect-error Multi-registration factories reject an unknown key.
	builder.addTransientFactory("unknownGroup", ["missing"], () => 0);

	// TypeScript reports a failed overload match on the key array argument.
	builder.registerSingletonFactory(
		"wrongType",
		// @ts-expect-error The parameter type must match the service of the key.
		["logger"],
		(config: Config) => config,
	);
	builder.addSingletonFactory(
		"wrongOrder",
		// @ts-expect-error The parameters follow the key order.
		["logger", "config"],
		(config: Config, logger: Logger) => [config, logger],
	);
	builder.registerTransientFactory(
		"multiAsSingle",
		// @ts-expect-error A multi-registration key gives an array.
		["handlers"],
		(handler: Handler) => handler,
	);
	// The same parameter types compile.
	builder.registerSingletonFactory(
		"rightType",
		["logger"],
		(logger: Logger) => logger,
	);
	builder.registerTransientFactory(
		"multiAsArray",
		["handlers"],
		(handlers: Handler[]) => handlers,
	);
});

test("the locator form still compiles", () => {
	const container = builder
		.registerSingletonFactory(
			"locator",
			(provider) => provider.get("logger"),
			"logger",
		)
		.registerScopedFactory("plain", () => 1)
		.addTransientFactory(
			"locatorGroup",
			(provider) => provider.getAll("handlers"),
			"handlers",
		)
		.build();

	expectTypeOf(container.get("locator")).toEqualTypeOf<Logger>();
	expectTypeOf(container.get("plain")).toEqualTypeOf<number>();
	expectTypeOf(container.getAll("locatorGroup")).toEqualTypeOf<Handler[][]>();

	// @ts-expect-error The locator form still rejects an unknown declared key.
	builder.registerSingletonFactory("invalid", () => ({}), "missing");
});

interface Clock {
	now(): number;
}

class SystemClock implements Clock {
	now(): number {
		return 0;
	}
}

interface Plugin {
	run(): void;
}

const ClockToken = interfaceToken<Clock>()("clock");
const PluginToken = interfaceToken<Plugin>()("plugins");

const tokenBuilder = builder
	.registerSingletonInterface(ClockToken, SystemClock)
	.addSingletonFactory("plugins", (): Plugin => ({ run() {} }));

test("an interface token in a key array gives the service type", () => {
	const container = tokenBuilder
		.registerSingletonFactory("singleton", [ClockToken], (clock) => {
			expectTypeOf(clock).toEqualTypeOf<Clock>();
			return clock;
		})
		.registerScopedFactory("scoped", [ClockToken], (clock) => clock)
		.registerTransientFactory("transient", [ClockToken], (clock) => clock)
		.addSingletonFactory("group", [ClockToken], (clock) => clock)
		.addScopedFactory("group", [ClockToken], (clock) => clock)
		.addTransientFactory("group", [ClockToken], (clock) => clock)
		.registerSingletonFactory("annotated", [ClockToken], (clock: Clock) =>
			clock.now(),
		)
		.build();

	expectTypeOf(container.get("singleton")).toEqualTypeOf<Clock>();
	expectTypeOf(container.get("scoped")).toEqualTypeOf<Clock>();
	expectTypeOf(container.get("transient")).toEqualTypeOf<Clock>();
	expectTypeOf(container.getAll("group")).toEqualTypeOf<Clock[]>();
	expectTypeOf(container.get("annotated")).toEqualTypeOf<number>();
});

test("a key array can mix tokens and plain keys", () => {
	tokenBuilder.registerSingletonFactory(
		"inline",
		["logger", ClockToken, PluginToken],
		(logger, clock, plugins) => {
			expectTypeOf(logger).toEqualTypeOf<Logger>();
			expectTypeOf(clock).toEqualTypeOf<Clock>();
			expectTypeOf(plugins).toEqualTypeOf<Plugin[]>();
			return 0;
		},
	);

	const keys = [ClockToken, "logger"] as const;
	tokenBuilder.registerScopedFactory("constant", keys, (clock, logger) => {
		expectTypeOf(clock).toEqualTypeOf<Clock>();
		expectTypeOf(logger).toEqualTypeOf<Logger>();
		return 0;
	});

	const trailing: readonly ["logger", ...(typeof ClockToken)[]] = ["logger"];
	tokenBuilder.addTransientFactory("rest", trailing, (logger, clock) => {
		expectTypeOf(logger).toEqualTypeOf<Logger>();
		expectTypeOf(clock).toEqualTypeOf<Clock | undefined>();
		return 0;
	});

	const leading: readonly [...(typeof ClockToken)[], "logger"] = ["logger"];
	tokenBuilder.addScopedFactory("rest", leading, (...values) => {
		expectTypeOf(values).toEqualTypeOf<
			[...(Clock | undefined)[], Logger | undefined]
		>();
		return 0;
	});

	const either = ClockToken as typeof ClockToken | "logger";
	tokenBuilder.registerSingletonFactory("either", [either], (value) => {
		expectTypeOf(value).toEqualTypeOf<Clock | Logger>();
		return 0;
	});
});

test("a token in a key array is still checked", () => {
	const Missing = interfaceToken<Clock>()("missing");
	const Other = interfaceToken<Plugin>()("clock");

	// @ts-expect-error No registration above has the key of the token.
	tokenBuilder.registerSingletonFactory("unknown", [Missing], () => 0);
	tokenBuilder.registerSingletonFactory(
		"wrongType",
		// @ts-expect-error The parameter type must match the service of the token.
		[ClockToken],
		(logger: Logger) => logger,
	);
	// The factory receives the registered service, whatever the token claims.
	tokenBuilder.registerSingletonFactory("other", [Other], (value) => {
		expectTypeOf(value).toEqualTypeOf<Clock>();
		return 0;
	});
});
