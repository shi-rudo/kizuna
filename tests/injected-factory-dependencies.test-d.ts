import { expectTypeOf, test } from "vitest";
import { ContainerBuilder } from "../src";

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
