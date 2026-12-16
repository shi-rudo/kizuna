// Each `expect:` comment comes before a registration that must report a
// type error with that text. The code before the first comment must compile.
import { ContainerBuilder } from "../../src";

class Database {
	query(): string {
		return "row";
	}
}
class Repository {
	constructor(readonly database: Database) {}
}
class Logger {
	log(): void {}
}
class Loggers {
	constructor(...loggers: Logger[]) {}
}
const base = () => new ContainerBuilder().registerSingleton("logger", Logger);

// Valid registrations keep their inferred types.
const valid = base()
	.registerSingleton("database", Database)
	.registerSingletonFactory(
		"injected",
		["database", "logger"],
		(database, logger) => [database.query(), logger] as const,
	)
	.registerScopedFactory(
		"located",
		(current) => new Repository(current.get("database")),
		"database",
	)
	.addTransientFactory(
		"handlers",
		(current) => current.get("logger"),
		"logger",
		"database",
	)
	.registerTransientFactory<"explicit", number>("explicit", () => 1)
	.build();
const injected: readonly [string, Logger] = valid.get("injected");
const explicit: number = valid.get("explicit");

const keys: string[] = ["database"];

export { explicit, injected, keys };

// expect: Key "database" is not registered above this registration
base().registerSingletonFactory(
	"repository",
	["database"],
	(database) => new Repository(database),
);
// expect: Key "cache" is not registered above this registration
base().addScopedFactory("repository", ["logger", "database", "cache"], () => 1);
// expect: Key "database" is not registered above this registration
base().registerScopedFactory("repository", (current) => current, "database");
// expect: Key "database" is not registered above this registration
base().addTransientFactory(
	"repository",
	(current) => current,
	"logger",
	"database",
);
// expect: is not registered above this registration
base().registerTransientFactory("repository", keys, () => 1);
// expect: needs a key registered above this registration
base().registerSingleton("repository", Repository, "database");
// expect: needs a key registered above this registration
base().registerSingleton("repository", Repository, "logger");
// expect: Constructor rest parameter needs a key registered above this registration
base().registerSingleton("loggers", Loggers, "logger", "database");
