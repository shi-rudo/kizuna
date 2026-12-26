import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));

describe("an exported container with scope values", () => {
	it.each([
		"typescript",
		"typescript-5.2",
		"typescript-5.9",
		"typescript-6",
	])("gets a declaration file from %s", (compiler) => {
		const output = mkdtempSync(join(tmpdir(), "kizuna-declarations-"));
		try {
			const result = spawnSync(
				process.execPath,
				[
					join(repositoryRoot, "node_modules", compiler, "bin", "tsc"),
					"-p",
					join(
						repositoryRoot,
						"tests/fixtures/tsconfig.exported-scope-values.json",
					),
					"--outDir",
					output,
					"--pretty",
					"false",
				],
				{ encoding: "utf8" },
			);

			expect(`${result.stdout}${result.stderr}`).toBe("");
			expect(
				readFileSync(join(output, "exported-scope-values.d.ts"), "utf8"),
			).toContain("ScopeValueDeclaration");
		} finally {
			rmSync(output, { recursive: true, force: true });
		}
	});
});
