/**
 * Validation Example
 *
 * Demonstrates the validation capabilities of the unified ContainerBuilder
 */
import { ContainerBuilder } from "../src/index";

// Example services
class Logger {
	log(message: string) {
		console.log(`[LOG]: ${message}`);
	}
}

class DatabaseService {
	constructor(private logger: Logger) {}
	connect() {
		this.logger.log("Connecting to database...");
	}
}

class UserService {
	constructor(
		private db: DatabaseService,
		private logger: Logger,
	) {}
	getUsers() {
		this.logger.log("Getting users...");
		this.db.connect();
	}
}

console.log("=== VALIDATION EXAMPLE ===\n");

// Example 1: Valid configuration
console.log("1. Testing valid configuration:");
const validBuilder = new ContainerBuilder()
	.registerSingleton("logger", Logger)
	.registerSingleton("db", DatabaseService, ["logger"])
	.registerScoped("userService", UserService, ["db", "logger"]);

const validationIssues = validBuilder.validate();
console.log(
	`Validation issues: ${validationIssues.length === 0 ? "None ✅" : validationIssues.map((issue) => issue.message).join(", ")}`,
);

// Example 2: Invalid configuration with missing dependencies
console.log("\n2. Testing invalid configuration with missing dependencies:");
// These directives keep the runtime validation example explicit. The typed API rejects both dependencies.
const invalidBuilder = new ContainerBuilder()
	// @ts-expect-error -- MissingLogger is not registered.
	.registerSingleton("DatabaseService", DatabaseService, ["MissingLogger"]) // Missing Logger
	.registerScoped("UserService", UserService, [
		"DatabaseService",
		// @ts-expect-error -- AnotherMissingLogger is not registered.
		"AnotherMissingLogger",
	]); // Missing Logger

const invalidationIssues = invalidBuilder.validate();
console.log(`Validation issues found: ${invalidationIssues.length}`);
invalidationIssues.forEach((issue, i) => {
	console.log(`  ${i + 1}. ${issue.message}`);
});

// Example 3: Build and use valid container
console.log("\n3. Building and using valid container:");
const revalidationIssues = validBuilder.validate();
if (revalidationIssues.length > 0) {
	console.error(
		`Revalidation failed with issues: ${revalidationIssues.map((issue) => issue.message).join(", ")}`,
	);
	throw new Error("Container build aborted due to validation issues.");
}
const container = validBuilder.build();

// userService is scoped: resolve it from a scope, not from the root container.
const scope = container.startScope();
try {
	const userService = scope.get("userService");
	userService.getUsers();
} finally {
	scope.dispose();
}

console.log("\n✅ Validation helps catch configuration issues before runtime!");
console.log("✅ Revalidation before building ensures consistency and safety!");

export { invalidBuilder, validBuilder };
