import { expectTypeOf, test } from "vitest";
import { ContainerBuilder, interfaceToken } from "../src";

interface LoggerContract {
	readonly kind: "logger";
}

class Logger implements LoggerContract {
	readonly kind = "logger" as const;
}

class Config {
	readonly kind = "config" as const;
}

class Feature {
	readonly kind = "feature" as const;
}

class Consumer {
	constructor(
		readonly logger: LoggerContract,
		readonly config: Config,
	) {}
}

class OptionalConsumer {
	constructor(readonly logger?: LoggerContract) {}
}

class RestConsumer {
	constructor(...loggers: LoggerContract[]) {
		void loggers;
	}
}

class OverloadedConsumer {
	constructor(value: LoggerContract);
	constructor(value: Config);
	constructor(readonly value: LoggerContract | Config) {}
}

type TaggedDependency<Tag extends string> = {
	readonly tag: Tag;
};

class ElevenOverloadConsumer {
	constructor(value: TaggedDependency<"one">);
	constructor(value: TaggedDependency<"two">);
	constructor(value: TaggedDependency<"three">);
	constructor(value: TaggedDependency<"four">);
	constructor(value: TaggedDependency<"five">);
	constructor(value: TaggedDependency<"six">);
	constructor(value: TaggedDependency<"seven">);
	constructor(value: TaggedDependency<"eight">);
	constructor(value: TaggedDependency<"nine">);
	constructor(value: TaggedDependency<"ten">);
	constructor(value: TaggedDependency<"eleven">);
	constructor(readonly value: TaggedDependency<string>) {}
}

interface LoggerVariant {
	readonly source: "logger";
}

interface ConfigVariant {
	readonly source: "config";
}

interface VariantConstructor {
	new (value: LoggerContract): LoggerVariant;
	new (value: Config): ConfigVariant;
}

declare const VariantService: VariantConstructor;

test("the root builder registry cannot be forged", () => {
	// @ts-expect-error A root builder always starts with an empty runtime registry.
	new ContainerBuilder<{ logger: Logger }>();
});

test("constructor registrations require one fixed service key", () => {
	const broadKey = null as unknown as string;
	const unionKey = null as unknown as "first" | "second";
	const patternKey = null as unknown as `service:${string}`;

	// @ts-expect-error A broad key would make every string appear registered.
	new ContainerBuilder().registerSingleton(broadKey, Logger);
	// @ts-expect-error A union would add a key that was not registered at runtime.
	new ContainerBuilder().registerScoped(unionKey, Logger);
	// @ts-expect-error An open pattern would add keys that were not registered at runtime.
	new ContainerBuilder().registerTransient(patternKey, Logger);
	// @ts-expect-error Constructor-based multi-registrations also reject broad keys.
	new ContainerBuilder().addSingleton(broadKey, Logger);
	// @ts-expect-error Constructor-based multi-registrations also reject union keys.
	new ContainerBuilder().addScoped(unionKey, Logger);
	// @ts-expect-error Constructor-based multi-registrations also reject open patterns.
	new ContainerBuilder().addTransient(patternKey, Logger);

	new ContainerBuilder().registerSingleton("service:123", Logger);
});

test("fixed keys that end in digits are accepted as written", () => {
	const provider = new ContainerBuilder()
		.registerSingleton("handler100", Logger)
		.registerSingleton("db00", Config)
		.registerSingletonFactory("db01", () => new Feature())
		.registerScoped("version1.0", Logger)
		.addTransient("plugin-0", Feature)
		.build();

	expectTypeOf(provider.get("handler100")).toEqualTypeOf<Logger>();
	expectTypeOf(provider.get("db00")).toEqualTypeOf<Config>();
	expectTypeOf(provider.get("db01")).toEqualTypeOf<Feature>();
	expectTypeOf(provider.get("version1.0")).toEqualTypeOf<Logger>();
	expectTypeOf(provider.getAll("plugin-0")).toEqualTypeOf<Feature[]>();
	expectTypeOf(
		interfaceToken<LoggerContract>()("email:007"),
	).toMatchTypeOf<"email:007">();
});

test("fixed keys named like Object members are accepted", () => {
	const provider = new ContainerBuilder()
		.registerSingleton("constructor", Logger)
		.registerSingletonFactory("toString", () => new Config())
		.addSingleton("valueOf", Feature)
		.registerScoped("hasOwnProperty", Logger)
		.build();

	expectTypeOf(provider.get("constructor")).toEqualTypeOf<Logger>();
	expectTypeOf(provider.get("toString")).toEqualTypeOf<Config>();
	expectTypeOf(provider.getAll("valueOf")).toEqualTypeOf<Feature[]>();
	expectTypeOf(
		interfaceToken<LoggerContract>()("isPrototypeOf"),
	).toMatchTypeOf<"isPrototypeOf">();
});

test("open patterns with a fixed ending are rejected", () => {
	const suffixKey = null as unknown as `${number}px`;
	const infixKey = null as unknown as `cache:${number}:entry`;
	const stringSuffixKey = null as unknown as `${string}:entry`;
	const stringInfixKey = null as unknown as `cache:${string}:entry`;
	const bigintSuffixKey = null as unknown as `${bigint}n`;
	const uppercaseKey = null as unknown as `KEY_${Uppercase<string>}`;
	const anyKey = null as any;

	// @ts-expect-error An open pattern with a fixed ending still covers many keys.
	new ContainerBuilder().registerSingleton(suffixKey, Logger);
	// @ts-expect-error An open pattern in the middle of a key covers many keys.
	new ContainerBuilder().registerSingletonFactory(infixKey, () => 1);
	// @ts-expect-error Multi-registrations reject the same patterns.
	new ContainerBuilder().addSingleton(infixKey, Logger);
	// @ts-expect-error Interface tokens reject the same patterns.
	interfaceToken<LoggerContract>()(suffixKey);
	// @ts-expect-error A string pattern with a fixed ending covers many keys.
	new ContainerBuilder().registerSingleton(stringSuffixKey, Logger);
	// @ts-expect-error A string pattern in the middle of a key covers many keys.
	new ContainerBuilder().registerSingleton(stringInfixKey, Logger);
	// @ts-expect-error A bigint pattern with a fixed ending covers many keys.
	new ContainerBuilder().registerSingleton(bigintSuffixKey, Logger);
	// @ts-expect-error An uppercase pattern covers many keys.
	new ContainerBuilder().registerSingleton(uppercaseKey, Logger);
	// @ts-expect-error A key typed any is not one fixed key.
	new ContainerBuilder().registerSingleton(anyKey, Logger);
});

test("constructor dependency keys match parameter types and positions", () => {
	const builder = new ContainerBuilder()
		.registerSingleton("logger", Logger)
		.registerSingleton("config", Config);

	const provider = builder
		.registerSingleton("singleton", Consumer, ["logger", "config"])
		.registerScoped("scoped", Consumer, ["logger", "config"])
		.registerTransient("transient", Consumer, ["logger", "config"])
		.build();

	expectTypeOf(provider.get("singleton")).toEqualTypeOf<Consumer>();
	expectTypeOf(provider.get("scoped")).toEqualTypeOf<Consumer>();
	expectTypeOf(provider.get("transient")).toEqualTypeOf<Consumer>();

	builder.registerSingleton<"explicit", typeof Consumer>("explicit", Consumer, [
		"logger",
		"config",
	]);
	// @ts-expect-error The second generic argument is the constructor type, not its instance type.
	builder.registerSingleton<"old-explicit", Consumer>(
		"old-explicit",
		Consumer,
		["logger", "config"],
	);

	// @ts-expect-error Unknown dependency keys must not compile.
	builder.registerSingleton("unknown", Consumer, ["logger", "missing"]);
	// @ts-expect-error Dependency keys must follow the constructor parameter order.
	builder.registerSingleton("wrong-order", Consumer, ["config", "logger"]);
	// @ts-expect-error Every required constructor parameter needs a dependency key.
	builder.registerSingleton("missing", Consumer, ["logger"]);
	// @ts-expect-error Zero-argument constructors reject extra dependency keys.
	builder.registerSingleton("extra", Logger, ["config"]);

	// @ts-expect-error Scoped registrations reject the wrong dependency type.
	builder.registerScoped("wrong-scoped", Consumer, ["logger", "logger"]);
	// @ts-expect-error Transient registrations reject the wrong dependency type.
	builder.registerTransient("wrong-transient", Consumer, ["config", "config"]);
});

test("constructor overloads accept every declared parameter tuple", () => {
	const builder = new ContainerBuilder()
		.registerSingleton("logger", Logger)
		.registerSingleton("config", Config)
		.registerSingleton("feature", Feature);

	const provider = builder
		.registerSingleton("logger-overload", OverloadedConsumer, ["logger"])
		.registerSingleton("config-overload", OverloadedConsumer, ["config"])
		.registerSingleton("variant", VariantService, ["logger"])
		.build();

	expectTypeOf(
		provider.get("logger-overload"),
	).toEqualTypeOf<OverloadedConsumer>();
	expectTypeOf(
		provider.get("config-overload"),
	).toEqualTypeOf<OverloadedConsumer>();
	expectTypeOf(provider.get("variant")).toEqualTypeOf<
		LoggerVariant | ConfigVariant
	>();

	// @ts-expect-error No constructor overload accepts Feature.
	builder.registerSingleton("invalid-overload", OverloadedConsumer, [
		"feature",
	]);
});

test("constructor dependency checks accept overloads beyond the former limit", () => {
	const builder = new ContainerBuilder()
		.registerSingletonFactory("first-dependency", () => ({
			tag: "one" as const,
		}))
		.registerSingletonFactory("last-dependency", () => ({
			tag: "eleven" as const,
		}));

	const provider = builder
		.registerSingleton("first-overload", ElevenOverloadConsumer, [
			"first-dependency",
		])
		.registerSingleton("last-overload", ElevenOverloadConsumer, [
			"last-dependency",
		])
		.build();

	expectTypeOf(
		provider.get("first-overload"),
	).toEqualTypeOf<ElevenOverloadConsumer>();
	expectTypeOf(
		provider.get("last-overload"),
	).toEqualTypeOf<ElevenOverloadConsumer>();
});

test("callable constructors keep their construct signatures", () => {
	const provider = new ContainerBuilder()
		.registerTransient("date", Date)
		.build();

	expectTypeOf(provider.get("date")).toEqualTypeOf<Date>();
});

test("optional and rest constructor parameters keep their tuple semantics", () => {
	const builder = new ContainerBuilder().registerSingleton("logger", Logger);

	builder.registerSingleton("optional-empty", OptionalConsumer);
	builder.registerSingleton("optional-value", OptionalConsumer, ["logger"]);
	builder.registerSingleton("rest-empty", RestConsumer);
	builder.registerSingleton("rest-values", RestConsumer, ["logger", "logger"]);

	// @ts-expect-error Optional parameters still reject incompatible services.
	builder.registerSingleton("optional-wrong", OptionalConsumer, ["missing"]);
	// @ts-expect-error Every rest dependency must match the rest parameter type.
	builder.registerSingleton("rest-wrong", RestConsumer, ["logger", "missing"]);
});

test("constructor-based multi-registrations use the same dependency checks", () => {
	const builder = new ContainerBuilder()
		.registerSingleton("logger", Logger)
		.registerSingleton("config", Config);

	builder.addSingleton("consumers", Consumer, ["logger", "config"]);
	builder.addScoped("consumers", Consumer, ["logger", "config"]);
	builder.addTransient("consumers", Consumer, ["logger", "config"]);

	// @ts-expect-error Singleton multi-registrations reject the wrong order.
	builder.addSingleton("bad-singletons", Consumer, ["config", "logger"]);
	// @ts-expect-error Scoped multi-registrations reject missing dependencies.
	builder.addScoped("bad-scoped", Consumer, ["logger"]);
	// @ts-expect-error Transient multi-registrations reject unknown dependencies.
	builder.addTransient("bad-transients", Consumer, ["logger", "missing"]);
});

test("a generic class with a type argument accepts every overload", () => {
	class Repository<T> {
		declare readonly entity?: T;
		constructor(logger: LoggerContract);
		constructor(logger: LoggerContract, config: Config);
		constructor(
			readonly logger: LoggerContract,
			readonly config?: Config,
		) {}
	}
	const builder = new ContainerBuilder()
		.registerSingleton("logger", Logger)
		.registerSingleton("config", Config);

	const provider = builder
		.registerSingleton("first", Repository<Feature>, ["logger"])
		.registerSingleton("last", Repository<Feature>, ["logger", "config"])
		.registerSingleton("generic", Repository, ["logger", "config"])
		.build();
	expectTypeOf(provider.get("first")).toEqualTypeOf<Repository<Feature>>();

	// @ts-expect-error TypeScript shows only the last overload of a generic class.
	builder.registerSingleton("documentedLimit", Repository, ["logger"]);
});
