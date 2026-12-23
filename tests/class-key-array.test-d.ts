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
