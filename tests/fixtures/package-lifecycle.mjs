// Runs the built package through a container lifecycle: build, resolve,
// scopes, sync disposal, and async disposal with async cleanup hooks.
// CI runs this file on Bun. It uses no runtime-specific API, so Node.js 24 or
// later can run it too. It uses `await using`, which Node.js 22 cannot parse.
import { ContainerBuilder, ContainerDisposedError } from "@shirudo/kizuna";

const cleaned = [];

function assert(condition, message) {
	if (!condition) {
		throw new Error(message);
	}
}

class Settings {
	constructor() {
		this.name = "smoke";
	}
}

class Pool {
	async [Symbol.asyncDispose]() {
		await new Promise((resolve) => setTimeout(resolve, 5));
		cleaned.push("Pool");
	}
}

class Repository {
	constructor(pool) {
		this.pool = pool;
	}

	dispose() {
		cleaned.push("Repository");
	}
}

class RequestContext {
	constructor() {
		this.id = crypto.randomUUID();
	}

	async dispose() {
		await Promise.resolve();
		cleaned.push("RequestContext");
	}
}

const container = new ContainerBuilder()
	.registerSingleton("Settings", Settings)
	.registerSingleton("Pool", Pool)
	.registerSingleton("Repository", Repository, ["Pool"])
	.registerScoped("RequestContext", RequestContext)
	.registerTransientFactory(
		"Greeting",
		["Settings", "RequestContext"],
		(settings, request) => `${settings.name}:${request.id}`,
	)
	.build();

const repository = container.get("Repository");
assert(repository === container.get("Repository"), "The singleton changed");
assert(repository.pool === container.get("Pool"), "The dependency changed");

const scope = container.startScope();
const context = scope.get("RequestContext");
assert(context === scope.get("RequestContext"), "The scoped value changed");
assert(scope.get("Repository") === repository, "The scope copied a singleton");
assert(
	scope.get("Greeting") === `smoke:${context.id}`,
	"The factory received the wrong dependency values",
);
await scope.disposeAsync();
assert(cleaned.join(",") === "RequestContext", "The scope cleanup failed");

let usingContextId;
{
	await using requestScope = container.startScope();
	usingContextId = requestScope.get("RequestContext").id;
}
assert(typeof usingContextId === "string", "The await using scope failed");
assert(
	cleaned.join(",") === "RequestContext,RequestContext",
	"The await using cleanup failed",
);

const syncContainer = new ContainerBuilder()
	.registerSingletonFactory("Value", () => ({
		[Symbol.dispose]() {
			cleaned.push("Value");
		},
	}))
	.build();
syncContainer.get("Value");
syncContainer.dispose();

await container.disposeAsync();
assert(
	cleaned.join(",") === "RequestContext,RequestContext,Value,Repository,Pool",
	`The cleanup order is ${cleaned.join(",")}`,
);

try {
	container.get("Settings");
	throw new Error("The disposed container resolved a service");
} catch (error) {
	if (!(error instanceof ContainerDisposedError)) {
		throw error;
	}
}
