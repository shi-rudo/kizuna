// Each `expect:` comment comes before a registration that must report a
// type error with that text. The code before the first comment must compile.
import {
	ContainerBuilder,
	interfaceToken,
	type MultiRegistration,
} from "kizuna-under-test";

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
	constructor(...loggers: Logger[]) {
		void loggers;
	}
}
class OptionalServices {
	constructor(logger?: Logger, database?: Database) {
		void [logger, database];
	}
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

// A key typed `any` is not checked, as before.
const anyKey: any = "database";
base().registerSingletonFactory("anyKeyed", [anyKey], () => 1);
base().registerSingletonFactory("anyLocated", () => 1, anyKey);

// A module names the registry that it needs, and include() keeps the keys
// above it.
const repositoryModule = (
	builder: ContainerBuilder<{ logger: Logger; database: Database }>,
) => builder.registerSingleton("repository", Repository, ["database"]);
const included = base()
	.registerSingleton("database", Database)
	.include(repositoryModule)
	.build();
const repository: Repository = included.get("repository");
const includedLogger: Logger = included.get("logger");

interface Plugin {
	name: string;
}
interface AuditPlugin extends Plugin {
	audit(): string;
}
const pluginModule = (
	builder: ContainerBuilder<{ plugins: MultiRegistration<Plugin> }>,
) => builder.addSingletonFactory("plugins", (): Plugin => ({ name: "module" }));
const plugins = new ContainerBuilder()
	.addSingletonFactory(
		"plugins",
		(): AuditPlugin => ({ name: "audit", audit: () => "ok" }),
	)
	.include(pluginModule)
	.build();

// A fixed key may end in digits in any form, or name a member of Object.
const numbered = base()
	.registerSingleton("handler100", Logger)
	.registerSingleton("db00", Database)
	.registerSingleton("constructor", Database)
	.build();
const handler: Logger = numbered.get("handler100");
const numberedDatabase: Database = numbered.get("db00");
const constructorDatabase: Database = numbered.get("constructor");

// An interface token in a key array gives the service type to the factory.
const LoggerToken = interfaceToken<Logger>()("logger");
const AuditToken = interfaceToken<Logger>()("audit");
const interfaces = new ContainerBuilder()
	.registerSingletonInterface(LoggerToken, Logger)
	.registerScopedInterface(AuditToken, Logger)
	.build();
const interfaceLogger: Logger = interfaces.get(LoggerToken);
const tokens = base()
	.registerSingleton("database", Database)
	.registerSingletonFactory(
		"fromTokens",
		[LoggerToken, "database"],
		(logger, database) => [logger, database.query()] as const,
	)
	.registerSingleton("firstOptional", OptionalServices, ["logger"])
	.registerSingleton("allOptional", OptionalServices, ["logger", "database"])
	.registerSingleton("noOptional", OptionalServices)
	.build();
const fromTokens: readonly [Logger, string] = tokens.get("fromTokens");
const borrowed = new ContainerBuilder()
	.borrowSingletonFrom(tokens, "database")
	.borrowSingletonFrom(tokens, LoggerToken)
	.build();
const borrowedLogger: Logger = borrowed.get(LoggerToken);

export {
	borrowedLogger,
	constructorDatabase,
	explicit,
	fromTokens,
	handler,
	includedLogger,
	injected,
	interfaceLogger,
	keys,
	numberedDatabase,
	repository,
};

// expect: Key "database" is not registered above this registration
base().registerSingletonFactory(
	"repository",
	["database"],
	(database) => new Repository(database),
);
// expect: Key "cache" is not registered above this registration
base().addScopedFactory("repository", ["logger", "database", "cache"], () => 1);
// expect: Argument of type '"database"' is not assignable to parameter of type '"logger"'
base().registerScopedFactory("repository", (current) => current, "database");
// expect: Argument of type '"database"' is not assignable to parameter of type '"logger"'
base().addTransientFactory(
	"repository",
	(current) => current,
	"logger",
	"database",
);
// expect: is not registered above this registration
base().registerTransientFactory("repository", keys, () => 1);
// expect: needs a key registered above this registration
base().registerSingleton("repository", Repository, ["database"]);
// expect: needs a key registered above this registration
base().registerSingleton("repository", Repository, ["logger"]);
// expect: Constructor rest parameter needs a key registered above this registration
base().registerSingleton("loggers", Loggers, ["logger", "database"]);
// expect: Property 'database' is missing
base().include(repositoryModule);
// expect: Property 'query' is missing
base().registerSingleton("database", Logger).include(repositoryModule);
// expect: Property 'audit' does not exist on type 'Plugin'
plugins.getAll("plugins").map((plugin) => plugin.audit());
// expect: parameter of type 'never'
base().registerSingleton(null as unknown as `${number}px`, Database);
// expect: Type 'undefined' is not assignable to type
base()
	.registerSingleton("database", Database)
	.registerSingleton("services", OptionalServices, [undefined, "database"]);
// expect: borrowSingletonFrom() needs one fixed key
new ContainerBuilder().borrowSingletonFrom(
	tokens,
	"logger" as "logger" | "database",
);
// expect: The registration needs a token with one fixed key
base().registerSingletonInterface(
	LoggerToken as typeof LoggerToken | typeof AuditToken,
	Logger,
);
// expect: The registration needs a token with one fixed key
base().registerScopedInterface(
	LoggerToken as typeof LoggerToken | typeof AuditToken,
	Logger,
);
// expect: The registration needs a token with one fixed key
base().registerTransientInterface(
	LoggerToken as typeof LoggerToken | typeof AuditToken,
	Logger,
);
