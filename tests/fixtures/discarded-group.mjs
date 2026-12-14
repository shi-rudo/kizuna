// Run in a separate process. A rejection that escapes the discarded group
// fails this process even when the caller handles the synchronous error.
import assert from "node:assert/strict";
import {
	ContainerBuilder,
	ContainerDisposedError,
	ServiceResolutionError,
} from "@shirudo/kizuna";

for (const method of ["dispose", "disposeAsync"]) {
	let shutdown;
	const root = new ContainerBuilder()
		.addTransientFactory("batch", async () => {
			throw new Error("earlier transient");
		})
		.addScopedFactory("batch", () => ({}))
		.addTransientFactory("batch", async (current) => {
			shutdown = current[method]();
			await Promise.resolve();
			throw new Error("closing transient");
		})
		.build();
	const scope = root.startScope();
	assert.throws(() => scope.getAll("batch"), ContainerDisposedError);
	await shutdown;
	await root.disposeAsync();
}

const root = new ContainerBuilder()
	.addTransientFactory("batch", async () => {
		throw new Error("first member");
	})
	.addTransientFactory("batch", () => {
		throw new Error("second member");
	})
	.build();
assert.throws(() => root.getAll("batch"), ServiceResolutionError);
root.dispose();
await new Promise((resolve) => setTimeout(resolve, 0));
