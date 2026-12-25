import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const fixtures = join(repositoryRoot, "tests", "fixtures");
const fixture = join(fixtures, "forward-keys.ts");

/**
 * The type errors of a compiler run, as text by fixture line, and the errors
 * in other files. Each `error TS` header starts a new error, so the lines
 * below a header belong to it.
 */
function compile(
	compiler: string,
	project: string,
): { byLine: Map<number, string>; elsewhere: string[] } {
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
	const byLine = new Map<number, string>();
	const elsewhere: string[] = [];
	let line = 0;
	for (const output of `${result.stdout}${result.stderr}`.split("\n")) {
		if (/error TS\d+/.test(output)) {
			const start = /forward-keys\.ts\((\d+),\d+\): error/.exec(output);
			line = start ? Number(start[1]) : 0;
			if (!start) {
				elsewhere.push(output);
			}
		}
		if (line > 0) {
			// tsc escapes the quotes inside a quoted type.
			const text = output.replaceAll('\\"', '"');
			byLine.set(line, `${byLine.get(line) ?? ""}${text}\n`);
		}
	}
	return { byLine, elsewhere };
}

/**
 * The text that the errors of each registration must contain, by the line of
 * its `expect:` comment, and the comment that owns each line.
 */
function expectations(): { texts: Map<number, string>; owner: number[] } {
	const lines = readFileSync(fixture, "utf8").split("\n");
	const texts = new Map<number, string>();
	const owner: number[] = [];
	let current = 0;
	lines.forEach((text, index) => {
		const match = /^\/\/ expect: (.+)$/.exec(text);
		if (match) {
			current = index + 1;
			texts.set(current, match[1]);
		}
		owner[index + 1] = current;
	});
	return { texts, owner };
}

/**
 * TypeScript 5.2 stops at the two registries when a module does not fit and
 * does not name the property that is missing. Later versions name it.
 */
const inOldest = (text: string): string =>
	/^Property '(database|query)' is missing$/.test(text)
		? "is not assignable to type '{ logger: Logger; database: Database; }'"
		: text;

describe("the type error for a key that is not registered above its consumer", () => {
	// TypeScript 7 checks the source. TypeScript 5.2, the oldest version that
	// the package supports, and the pinned 5.9 and 6.0 releases check the built
	// declarations as a consumer does; before 7, the error lists every
	// overload, where TypeScript 7 reports only the last one.
	it.each([
		["typescript", "tsconfig.forward-keys.json"],
		["typescript-5.2", "tsconfig.forward-keys-dist.json"],
		["typescript-5.9", "tsconfig.forward-keys-dist.json"],
		["typescript-6", "tsconfig.forward-keys-dist.json"],
	])("names the key or the rule with %s, and accepts the valid registrations", (compiler, project) => {
		const { byLine, elsewhere } = compile(compiler, project);
		const { texts, owner } = expectations();

		const found = new Map<number, string>();
		const unexpected: number[] = [];
		for (const [line, error] of byLine) {
			if (owner[line] === 0) {
				unexpected.push(line);
			} else {
				found.set(owner[line], `${found.get(owner[line]) ?? ""}${error}`);
			}
		}
		const report = [...texts].map(([line, text]) => [
			line,
			found
				.get(line)
				?.includes(compiler === "typescript-5.2" ? inOldest(text) : text) ??
				false,
		]);

		expect({ report, unexpected, elsewhere }).toEqual({
			report: [...texts.keys()].map((line) => [line, true]),
			unexpected: [],
			elsewhere: [],
		});
	});
});
