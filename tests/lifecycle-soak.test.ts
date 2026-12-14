import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const script = fileURLToPath(
	new URL("./soak/lifecycle-soak.mjs", import.meta.url),
);
const bundle = fileURLToPath(new URL("../dist/index.mjs", import.meta.url));

interface SoakSummary {
	readonly rounds: number;
	readonly leaked: number;
	readonly failures: readonly string[];
}

/**
 * A short run of the soak test keeps the script working. The long run is the
 * soak workflow.
 */
describe("the lifecycle soak test", () => {
	it("runs every planned path and leaves nothing open in a short run", () => {
		if (!existsSync(bundle)) {
			throw new Error(
				"dist/index.mjs not found. Run `pnpm build` before the soak test.",
			);
		}
		const runtimeArguments = process.versions.bun ? [] : ["--expose-gc"];

		const result = spawnSync(process.execPath, [...runtimeArguments, script], {
			cwd: repositoryRoot,
			encoding: "utf8",
			env: {
				...process.env,
				KIZUNA_SOAK_SECONDS: "2",
				KIZUNA_SOAK_SAMPLE_SECONDS: "0.5",
			},
			timeout: 60_000,
		});

		const summary = JSON.parse(
			result.stdout.trim().split("\n").at(-1) ?? "{}",
		) as SoakSummary;
		expect({ status: result.status, failures: summary.failures }).toEqual({
			status: 0,
			failures: [],
		});
		expect([summary.rounds > 0, summary.leaked]).toEqual([true, 0]);
	}, 60_000);
});
