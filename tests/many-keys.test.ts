import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));

const compile = (compiler: string, ...options: string[]): string => {
	const result = spawnSync(
		process.execPath,
		[
			join(repositoryRoot, "node_modules", compiler, "bin", "tsc"),
			"--pretty",
			"false",
			...options,
		],
		{ encoding: "utf8" },
	);
	return `${result.stdout}${result.stderr}`;
};
const project = (name: string) =>
	join(repositoryRoot, "tests", "fixtures", name);

describe("the types of a large registry", () => {
	it.each([
		"typescript",
		"typescript-5.2",
		"typescript-5.9",
		"typescript-6",
	])("accept a factory with a key array below 400 keys in %s", (compiler) => {
		expect(compile(compiler, "-p", project("tsconfig.many-keys.json"))).toBe(
			"",
		);
	});
});

describe("a key that is not registered", () => {
	it("gets an error that names the registered keys", () => {
		expect(
			compile("typescript", "-p", project("tsconfig.unknown-key.json")),
		).toContain("not assignable to parameter of type '\"logger\"'");
	});
});
