import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const fixtures = join(repositoryRoot, "tests", "fixtures");

describe("a long chain of builder modules", () => {
	// TypeScript 7 checks the source. TypeScript 5.2, the oldest version that
	// the package supports, and the pinned 5.9 and 6.0 releases check the built
	// declarations as a consumer does.
	it.each([
		["typescript", "tsconfig.module-chain.json"],
		["typescript-5.2", "tsconfig.module-chain-dist.json"],
		["typescript-5.9", "tsconfig.module-chain-dist.json"],
		["typescript-6", "tsconfig.module-chain-dist.json"],
	])("compiles chains of 60 modules that add to one multi-registration key with %s", (compiler, project) => {
		const result = spawnSync(
			process.execPath,
			[
				join(repositoryRoot, "node_modules", compiler, "bin", "tsc"),
				"-p",
				join(fixtures, project),
				"--pretty",
				"false",
			],
			{ cwd: repositoryRoot, encoding: "utf8" },
		);

		expect(`${result.stdout}${result.stderr}`).toBe("");
	});
});
