// Check runtime reporting outside the test runner. The first caller
// deliberately ignores a Promise shared with a later, failed lookup.
import assert from "node:assert/strict";
import {
	ContainerBuilder,
	ContainerDisposedError,
	ServiceResolutionError,
} from "@shirudo/kizuna";

const unhandled = [];
process.on("unhandledRejection", (error) => unhandled.push(error));
for (const delivered of [false, true]) {
	for (const failure of ["throw", "shutdown"]) {
		const pending = Promise.withResolvers();
		let fail = false;
		const root = new ContainerBuilder()
			.registerSingletonFactory("pool", () => pending.promise)
			.addSingletonFactory("batch", ["pool"], (pool) => pool)
			.addTransientFactory("batch", (current) => {
				if (fail) {
					if (failure === "throw") throw new Error("member failed");
					current.dispose();
				}
				return {};
			})
			.build();
		const first = root.startScope();
		const second = root.startScope();
		if (delivered) first.getAll("batch");
		fail = true;
		assert.throws(
			() => second.getAll("batch"),
			failure === "throw" ? ServiceResolutionError : ContainerDisposedError,
		);
		const error = new Error("pool unavailable");
		pending.reject(error);
		await new Promise((resolve) => setTimeout(resolve, 5));
		assert.deepEqual(unhandled.splice(0), delivered ? [error] : []);
		await first.disposeAsync();
		await second.disposeAsync();
		await root.disposeAsync();
	}
}

// A retry creates a new Promise. A previous delivery does not make
// the caller responsible for the retry that a later failure discards.
let pending = Promise.withResolvers();
let retry = false;
const root = new ContainerBuilder()
	.registerSingletonFactory("pool", () => pending.promise)
	.addSingletonFactory("batch", ["pool"], (pool) => pool)
	.addTransientFactory("batch", () => {
		if (retry) throw new Error("member failed");
		return {};
	})
	.build();
const [initial] = root.getAll("batch");
pending.reject(new Error("first attempt"));
await assert.rejects(initial, /first attempt/);
pending = Promise.withResolvers();
retry = true;
assert.throws(() => root.getAll("batch"), ServiceResolutionError);
pending.reject(new Error("retry failed"));
await new Promise((resolve) => setTimeout(resolve, 5));
assert.deepEqual(unhandled, []);
await root.disposeAsync();
