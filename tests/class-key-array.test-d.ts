import { expectTypeOf, test } from "vitest";
import { ContainerBuilder } from "../src";

class Logger {
	readonly kind = "logger" as const;
}
class Database {
	readonly kind = "database" as const;
}
class Repository {
	constructor(
		readonly database: Database,
		readonly logger: Logger,
	) {}
}
class OptionalLogger {
	constructor(readonly logger?: Logger) {}
}
class TwoOptional {
	constructor(
		readonly logger?: Logger,
		readonly database?: Database,
	) {}
}
class OptionalThenRest {
	constructor(database: Database, logger?: Logger, ...databases: Database[]) {
		void [database, logger, databases];
	}
}
class Loggers {
	constructor(...loggers: Logger[]) {
		void loggers;
	}
}

const base = () =>
	new ContainerBuilder()
		.registerSingleton("logger", Logger)
		.registerSingleton("database", Database);

test("a class registration takes its dependency keys as one array", () => {
	const keys = ["database", "logger"] as const;
	const container = base()
		.registerScoped("inline", Repository, ["database", "logger"])
		.registerScoped("readonly", Repository, keys)
		.build();

	expectTypeOf(container.get("inline")).toEqualTypeOf<Repository>();
	expectTypeOf(container.get("readonly")).toEqualTypeOf<Repository>();
});

test("the array is optional when the constructor needs no argument", () => {
	base()
		.registerScoped("none", Logger)
		.registerScoped("empty", Logger, [])
		.registerScoped("optional", OptionalLogger)
		.registerScoped("given", OptionalLogger, ["logger"])
		.registerScoped("no-rest", Loggers)
		.registerScoped("rest", Loggers, ["logger", "logger"]);

	// @ts-expect-error Each required parameter needs a key.
	base().registerScoped("missing", Repository);
	// @ts-expect-error An empty array has no key for the required parameters.
	base().registerScoped("empty", Repository, []);
	// @ts-expect-error The second parameter has no key.
	base().registerScoped("short", Repository, ["database"]);
	// @ts-expect-error The constructor has two parameters.
	base().registerScoped("long", Repository, ["database", "logger", "logger"]);
});

test("keys outside of the array do not compile", () => {
	// @ts-expect-error The keys must be in an array.
	base().registerSingleton("one", Loggers, "logger");
	// @ts-expect-error The keys must be in an array.
	base().registerScoped("two", Repository, "database", "logger");
	// @ts-expect-error All keys must be in the same array.
	base().addTransient("split", Repository, ["database"], ["logger"]);
});

test("an array without fixed keys does not compile", () => {
	const keys: string[] = ["database", "logger"];

	// @ts-expect-error The compiler cannot check the keys of a string array.
	base().registerScoped("dynamic", Repository, keys);
});

test("a key array cannot skip an optional parameter", () => {
	base()
		.registerScoped("none", TwoOptional)
		.registerScoped("empty", TwoOptional, [])
		.registerScoped("first", TwoOptional, ["logger"])
		.registerScoped("both", TwoOptional, ["logger", "database"])
		.registerScoped("required", OptionalThenRest, ["database"])
		.registerScoped("optional", OptionalThenRest, ["database", "logger"])
		.addScoped("rest", OptionalThenRest, [
			"database",
			"logger",
			"database",
			"database",
		])
		// A factory can pass undefined for the skipped parameter.
		.registerScopedFactory(
			"factory",
			["database"],
			(database) => new TwoOptional(undefined, database),
		);

	// @ts-expect-error undefined is not a key.
	base().registerScoped("skip", TwoOptional, [undefined, "database"]);
	// @ts-expect-error undefined is not a key at the end either.
	base().registerScoped("end", TwoOptional, ["logger", undefined]);
	// @ts-expect-error Multi-registrations reject undefined too.
	base().addScoped("group", TwoOptional, [undefined]);
	const skipped = ["database", undefined, "database"] as const;
	// @ts-expect-error undefined is not a key before a rest parameter.
	base().registerScoped("skipBeforeRest", OptionalThenRest, skipped);
	// @ts-expect-error The first parameter needs a Logger.
	base().registerScoped("wrong", TwoOptional, ["database"]);
	// @ts-expect-error The constructor has two parameters.
	base().registerScoped("long", TwoOptional, ["logger", "database", "logger"]);
	// @ts-expect-error The first parameter is required.
	base().registerScoped("missing", OptionalThenRest);
});

test("a required parameter that accepts undefined needs a key", () => {
	class Nullable {
		constructor(readonly logger: Logger | undefined) {}
	}

	base().registerScoped("given", Nullable, ["logger"]);
	// @ts-expect-error The parameter is required.
	base().registerScoped("absent", Nullable);
	// @ts-expect-error undefined is not a key.
	base().registerScoped("skip", Nullable, [undefined]);
});
