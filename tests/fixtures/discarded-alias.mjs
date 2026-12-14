// A rejection without a consumer terminates this process. Leave the owner
// open for one turn so its disposal cannot hide an unhandled rejection.
import assert from "node:assert/strict";
import {
	ContainerBuilder,
	ContainerDisposedError,
	ServiceResolutionError,
} from "@shirudo/kizuna";

const scenario = process.argv[2];
const methods =
	scenario === "listener" ? ["dispose"] : ["dispose", "disposeAsync"];
for (const method of methods) {
	const pending = Promise.withResolvers();
	let shutdown;
	const root = new ContainerBuilder()
		.registerSingletonFactory("pool", () => pending.promise)
		.registerSingletonFactory("db", ["pool"], (pool) => pool)
		.registerScopedFactory("connection", () => pending.promise)
		.registerScopedFactory("client", (current) => {
			if (scenario === "root") {
				const connection = current.get("connection");
				shutdown = root[method]();
				return connection;
			}
			const db = current.get("db");
			if (scenario === "chain") shutdown = current[method]();
			return db;
		})
		.addSingletonFactory("batch", ["pool"], (pool) => pool)
		.addTransientFactory("batch", (current) => {
			shutdown = current[method]();
			return {};
		})
		.build({
			diagnostics: {
				level: "debug",
				listener(event) {
					if (
						scenario === "listener" &&
						event.code === "SERVICE_CREATED" &&
						event.serviceKey === "client"
					) {
						scope.dispose();
					}
				},
			},
		});
	const scope = root.startScope();
	assert.throws(
		() => (scenario === "group" ? scope.getAll("batch") : scope.get("client")),
		scenario === "root" ? ServiceResolutionError : ContainerDisposedError,
	);
	await shutdown;
	pending.reject(new Error("pool unavailable"));
	await new Promise((resolve) => setTimeout(resolve, 0));
	await scope.disposeAsync();
	await root.disposeAsync();
}
