import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";

const bundle = fileURLToPath(new URL("../dist/index.mjs", import.meta.url));

/** Some hardened runtimes freeze the global object before any module loads. */
describe("the package in a runtime with a frozen global object", () => {
	// Deno cannot run this scenario: it fails at its own exit when the global
	// object is frozen, also without Kizuna. The next test runs on Deno too.
	it.skipIf(process.versions.deno)(
		"loads and builds a container",
		() => {
			if (!existsSync(bundle)) {
				throw new Error("dist/index.mjs not found. Run `pnpm build` first.");
			}
			const script = `
			Object.freeze(globalThis);
			const { ContainerBuilder } = await import(${JSON.stringify(pathToFileURL(bundle).href)});
			class Query { then(resolve) { resolve([]); } }
			const container = new ContainerBuilder().registerSingleton("query", Query).build();
			console.log(container.get("query") instanceof Query);
		`;

			const result = spawnSync(
				process.execPath,
				["--input-type=module", "-e", script],
				{ encoding: "utf8", timeout: 30_000 },
			);

			expect({ status: result.status, output: result.stdout.trim() }).toEqual({
				status: 0,
				output: "true",
			});
		},
		30_000,
	);

	it("loads when the global object refuses the shared key", async () => {
		const key = Symbol.for("@shirudo/kizuna.constructed.v1");
		const original = Object.getOwnPropertyDescriptor(globalThis, key);
		Reflect.deleteProperty(globalThis, key);
		Object.defineProperty(globalThis, key, {
			configurable: true,
			get: () => undefined,
			set: () => {
				throw new TypeError("object is not extensible");
			},
		});
		try {
			vi.resetModules();
			const { ContainerBuilder } = await import("../src");
			class Query {
				// biome-ignore lint/suspicious/noThenProperty: a lazy query is a thenable class
				then(resolve: (rows: unknown[]) => void): void {
					resolve([]);
				}
			}
			const container = new ContainerBuilder()
				.registerSingleton("query", Query)
				.build();

			expect(container.get("query")).toBeInstanceOf(Query);
		} finally {
			Reflect.deleteProperty(globalThis, key);
			if (original) {
				Object.defineProperty(globalThis, key, original);
			}
			vi.resetModules();
		}
	});
});
