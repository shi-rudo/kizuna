import { expectTypeOf, test } from "vitest";
import {
	ContainerBuilder,
	interfaceToken,
	type MultiRegistration,
} from "../src";

class Logger {
	log(): void {}
}

class Clock {
	now(): number {
		return 0;
	}
}

class Booking {
	constructor(
		readonly logger: Logger,
		readonly clock: Clock,
	) {}
}

interface Plugin {
	name: string;
}

// A module names the exact registry that it needs.
const bookingModule = (
	builder: ContainerBuilder<{
		logger: Logger;
		clock: Clock;
		plugins: MultiRegistration<Plugin>;
	}>,
) =>
	builder
		.registerSingleton("booking", Booking, ["logger", "clock"])
		.registerSingletonFactory(
			"injected",
			["logger", "clock"],
			(logger, clock) => new Booking(logger, clock),
		)
		.registerSingletonFactory(
			"located",
			(current) => new Booking(current.get("logger"), current.get("clock")),
		)
		.registerSingletonFactory("names", (current) =>
			current.getAll("plugins").map((plugin) => plugin.name),
		);

const above = () =>
	new ContainerBuilder()
		.registerSingleton("logger", Logger)
		.registerSingleton("clock", Clock)
		.registerSingleton("extra", Clock)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "audit" }));

test("include() adds the services of a module to the registry above it", () => {
	const container = above().include(bookingModule).build();

	expectTypeOf(container.get("booking")).toEqualTypeOf<Booking>();
	expectTypeOf(container.get("injected")).toEqualTypeOf<Booking>();
	expectTypeOf(container.get("located")).toEqualTypeOf<Booking>();
	expectTypeOf(container.get("names")).toEqualTypeOf<string[]>();
	expectTypeOf(container.get("extra")).toEqualTypeOf<Clock>();
	expectTypeOf(container.getAll("plugins")).toEqualTypeOf<Plugin[]>();
});

test("include() types an inline module with the registry above it", () => {
	const container = new ContainerBuilder()
		.registerSingleton("logger", Logger)
		.include((builder) =>
			builder.registerSingletonFactory("clock", ["logger"], (logger) => {
				expectTypeOf(logger).toEqualTypeOf<Logger>();
				return new Clock();
			}),
		)
		.build();

	expectTypeOf(container.get("clock")).toEqualTypeOf<Clock>();
});

test("include() rejects a registry that does not have what the module needs", () => {
	new ContainerBuilder()
		.registerSingleton("logger", Logger)
		// @ts-expect-error The registry above has no "clock" and no "plugins".
		.include(bookingModule);

	above()
		.registerSingleton("logger2", Logger)
		// @ts-expect-error "logger2" is a Logger here, and the module needs a Clock.
		.include((builder: ContainerBuilder<{ logger2: Clock }>) => builder);

	new ContainerBuilder()
		.registerSingleton("logger", Logger)
		.registerSingleton("clock", Clock)
		.registerSingletonFactory("plugins", (): Plugin => ({ name: "audit" }))
		// @ts-expect-error "plugins" has one registration, and the module needs multiple.
		.include(bookingModule);

	const needsOnePlugin = (builder: ContainerBuilder<{ plugins: Plugin }>) =>
		builder;
	// @ts-expect-error "plugins" has multiple registrations, and the module needs one.
	above().include(needsOnePlugin);
});

test("include() rejects a module that does not return its builder", () => {
	// @ts-expect-error The module must return the builder that it received.
	new ContainerBuilder().include((builder) => {
		builder.registerSingleton("logger", Logger);
	});
});

test("include() keeps the services of both for a key that both add to", () => {
	interface AuditPlugin extends Plugin {
		audit(): string;
	}
	const pluginModule = (
		builder: ContainerBuilder<{ plugins: MultiRegistration<Plugin> }>,
	) => builder.addSingletonFactory("plugins", (): Plugin => ({ name: "m" }));
	const withAudit = () =>
		new ContainerBuilder().addSingletonFactory(
			"plugins",
			(): AuditPlugin => ({ name: "a", audit: () => "ok" }),
		);

	const named = withAudit().include(pluginModule).build();
	const unnamed = withAudit()
		.include((builder: ContainerBuilder) =>
			builder.addSingletonFactory("plugins", (): Plugin => ({ name: "m" })),
		)
		.build();

	expectTypeOf(named.getAll("plugins")).toEqualTypeOf<
		(AuditPlugin | Plugin)[]
	>();
	expectTypeOf(unnamed.getAll("plugins")).toEqualTypeOf<
		(AuditPlugin | Plugin)[]
	>();
});

test("include() keeps the type above for a key that the module also needs", () => {
	class ConsoleLogger extends Logger {
		flush(): void {}
	}
	const needsLogger = (builder: ContainerBuilder<{ logger: Logger }>) =>
		builder;

	const container = new ContainerBuilder()
		.registerSingleton("logger", ConsoleLogger)
		.include(needsLogger)
		.build();

	expectTypeOf(container.get("logger").flush).toEqualTypeOf<() => void>();
});

test("include() adds no keys for a module typed any", () => {
	const container = new ContainerBuilder()
		.registerSingleton("logger", Logger)
		.include((builder: any) => builder)
		.build();

	expectTypeOf(container.get("logger")).toEqualTypeOf<Logger>();
	// @ts-expect-error The module registered no "missing" key.
	container.get("missing");
});

test("include() adds only the fixed keys of a module with an index signature", () => {
	const loose = (builder: ContainerBuilder<Record<string, Logger>>) =>
		builder.registerSingleton("audit", Clock);

	const container = new ContainerBuilder()
		.registerSingleton("logger", Logger)
		.include(loose)
		.build();

	expectTypeOf(container.get("audit")).toEqualTypeOf<Clock>();
	// @ts-expect-error The module registered no "missing" key.
	container.get("missing");
});

test("include() keeps an interface token whose type the module needs wider", () => {
	interface LogBase {
		log(): void;
	}
	interface LevelLogger extends LogBase {
		level: number;
	}
	const LoggerToken = interfaceToken<LevelLogger>()("Logger");
	class FileLogger implements LevelLogger {
		level = 1;
		log(): void {}
	}
	const needsBase = (builder: ContainerBuilder<{ Logger: LogBase }>) => builder;

	const container = new ContainerBuilder()
		.registerSingletonInterface(LoggerToken, FileLogger)
		.include(needsBase)
		.build();

	expectTypeOf(container.get(LoggerToken)).toEqualTypeOf<LevelLogger>();
});

test("include() widens a multi-registration key that the module needs wider", () => {
	interface AuditPlugin extends Plugin {
		audit(): string;
	}
	const readsPlugins = (
		builder: ContainerBuilder<{ plugins: MultiRegistration<Plugin> }>,
	) => builder;

	const container = new ContainerBuilder()
		.addSingletonFactory(
			"plugins",
			(): AuditPlugin => ({ name: "a", audit: () => "ok" }),
		)
		.include(readsPlugins)
		.build();

	expectTypeOf(container.getAll("plugins")).toEqualTypeOf<
		(AuditPlugin | Plugin)[]
	>();
});

test("include() keeps a multi-registration key that the module adds to with its own type", () => {
	const addsPlugin = (
		builder: ContainerBuilder<{ plugins: MultiRegistration<Plugin> }>,
	) => builder.addSingletonFactory("plugins", (): Plugin => ({ name: "m" }));
	const declaresAny = (builder: ContainerBuilder<{ plugins: any }>) => builder;

	const container = above().include(addsPlugin).include(declaresAny).build();

	expectTypeOf(container.getAll("plugins")).toEqualTypeOf<Plugin[]>();
});

test("include() adds no keys for a module whose registry is never", () => {
	// add*() on a key with one registration types the builder as never.
	const broken = (builder: ContainerBuilder<{ logger: Logger }>) =>
		builder.addSingleton("logger", Logger);

	const included = new ContainerBuilder()
		.registerSingleton("logger", Logger)
		.include(broken);

	expectTypeOf(included).toEqualTypeOf<ContainerBuilder<never>>();
});

test("include() adds no keys for a template literal index signature", () => {
	const loose = (
		builder: ContainerBuilder<{ [key: `plugin:${string}`]: Logger }>,
	) => builder.registerSingleton("audit", Clock);

	const container = new ContainerBuilder().include(loose).build();

	expectTypeOf(container.get("audit")).toEqualTypeOf<Clock>();
	// @ts-expect-error The module registered no "plugin:missing" key.
	container.get("plugin:missing");
});

test("include() adds no optional key of a module", () => {
	const optional = (builder: ContainerBuilder<{ cache?: Logger }>) =>
		builder.registerSingleton("audit", Clock);

	const container = new ContainerBuilder().include(optional).build();

	expectTypeOf(container.get("audit")).toEqualTypeOf<Clock>();
	// @ts-expect-error The module did not register "cache".
	container.get("cache");
});

test("include() keeps a multi-registration key that the module types never", () => {
	const neverHandlers = (builder: ContainerBuilder) =>
		builder as unknown as ContainerBuilder<{ plugins: never; clock: Clock }>;

	const container = above().include(neverHandlers).build();

	expectTypeOf(container.getAll("plugins")).toEqualTypeOf<Plugin[]>();
});
