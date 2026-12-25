import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const fixtures = join(repositoryRoot, "tests", "fixtures");

/**
 * The type instantiations that the chained registry of the large declared
 * graph adds to the library itself. Measured on 2026-12-14 with the pinned
 * TypeScript version: 93,875. The checks that name a key that is not
 * registered above raised it to 105,903 on 2026-12-16; the array proof for
 * TypeScript 5.2 lowered it to 101,734. The budget leaves about 15 % for
 * changes. A TypeScript upgrade can change the count; measure again then.
 */
const instantiationBudget = 117_000;

/**
 * The same for a registry that includes 28 modules, measured on 2026-12-26:
 * 92,995. A member of `ServiceContainer` or `ContainerBuilder` with a conditional
 * type of the registry makes TypeScript compare each member again for every
 * module. That raised the count to 12 million.
 */
const moduleBudget = 110_000;

function instantiations(project: string): number {
	const result = spawnSync(
		process.execPath,
		[
			join(repositoryRoot, "node_modules", "typescript", "bin", "tsc"),
			"-p",
			join(fixtures, project),
			"--extendedDiagnostics",
		],
		{ cwd: repositoryRoot, encoding: "utf8" },
	);
	const output = `${result.stdout}${result.stderr}`;
	if (result.status !== 0) {
		throw new Error(`tsc failed for ${project}:\n${output}`);
	}
	const match = /Instantiations:\s+(\d+)/.exec(output);
	if (!match) {
		throw new Error(`tsc printed no instantiation count:\n${output}`);
	}
	return Number(match[1]);
}

describe("the type cost of a large declared graph", () => {
	it("stays within its instantiation budget", () => {
		const library = instantiations("tsconfig.library.json");

		const graph = instantiations("tsconfig.large-graph.json");

		expect(graph - library).toBeLessThanOrEqual(instantiationBudget);
	});

	it("stays within its instantiation budget with many modules", () => {
		const library = instantiations("tsconfig.library.json");

		const modules = instantiations("tsconfig.large-modules.json");

		expect(modules - library).toBeLessThanOrEqual(moduleBudget);
	});
});
