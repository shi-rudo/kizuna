import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { ContainerBuilder, DisposalError } from "../src";

type BunRuntime = { gc(force: boolean): void };

/** Runs a full garbage collection in Node.js and in Bun. */
const collectGarbage: () => void = (() => {
	const bun = (globalThis as { Bun?: BunRuntime }).Bun;
	if (bun) {
		return () => bun.gc(true);
	}
	setFlagsFromString("--expose-gc");
	return runInNewContext("gc") as () => void;
})();

// A WeakRef keeps its target until the current task ends.
const nextTask = (): Promise<void> =>
	new Promise((resolve) => setTimeout(resolve, 0));

describe("a disposed root container", () => {
	it("keeps no reference to values that an aborted disposeAsync() never cleaned up", async () => {
		const controller = new AbortController();
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => ({ dispose() {} }))
			.addSingletonFactory("plugins", () => ({ dispose() {} }))
			.registerSingletonFactory("consumer", ["pool", "plugins"], () => ({
				// This cleanup never settles, so the abort abandons its dependencies.
				dispose: () => new Promise<void>(() => undefined),
			}))
			.build();
		const pool = new WeakRef(container.get("pool"));
		const plugin = new WeakRef(container.getAll("plugins")[0]);
		container.get("consumer");
		const disposal = container.disposeAsync({ signal: controller.signal });
		controller.abort(new Error("shutdown timeout"));
		await expect(disposal).rejects.toBeInstanceOf(DisposalError);

		await nextTask();
		collectGarbage();
		await nextTask();
		collectGarbage();

		expect([pool.deref(), plugin.deref()]).toEqual([undefined, undefined]);
		// The container itself stays reachable until here.
		expect(() => container.get("pool")).toThrow();
	});
});
