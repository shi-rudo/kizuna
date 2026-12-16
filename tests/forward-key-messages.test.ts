import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const fixtures = join(repositoryRoot, "tests", "fixtures");

/** The type errors of the fixture, by line number. */
function errorsByLine(): Map<number, string> {
	const result = spawnSync(
		process.execPath,
		[
			join(repositoryRoot, "node_modules", "typescript", "bin", "tsc"),
			"-p",
			join(fixtures, "tsconfig.forward-keys.json"),
			"--pretty",
			"false",
		],
		{ cwd: repositoryRoot, encoding: "utf8" },
	);
	const errors = new Map<number, string>();
	let line = 0;
	for (const output of `${result.stdout}${result.stderr}`.split("\n")) {
		const start = /forward-keys\.ts\((\d+),\d+\): error/.exec(output);
		if (start) {
			line = Number(start[1]);
		}
		if (line > 0) {
			// tsc escapes the quotes inside a quoted type.
			const text = output.replaceAll('\\"', '"');
			errors.set(line, `${errors.get(line) ?? ""}${text}\n`);
		}
	}
	return errors;
}

/**
 * The text that the errors of each registration must contain, by the line of
 * its `expect:` comment, and the lines that each registration covers.
 */
function expectations(): { texts: Map<number, string>; owner: number[] } {
	const lines = readFileSync(join(fixtures, "forward-keys.ts"), "utf8").split(
		"\n",
	);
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

describe("the type error for a key that is not registered above its consumer", () => {
	it("names the key, or the rule for a constructor parameter, and accepts the valid registrations", () => {
		const errors = errorsByLine();
		const { texts, owner } = expectations();

		const found = new Map<number, string>();
		const unexpected: number[] = [];
		for (const [line, error] of errors) {
			if (owner[line] === 0) {
				unexpected.push(line);
			} else {
				found.set(owner[line], `${found.get(owner[line]) ?? ""}${error}`);
			}
		}
		const report = [...texts].map(([line, text]) => [
			line,
			found.get(line)?.includes(text) ?? false,
		]);

		expect({ report, unexpected }).toEqual({
			report: [...texts.keys()].map((line) => [line, true]),
			unexpected: [],
		});
	});
});
