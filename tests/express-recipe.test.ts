import { spawnSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));

const examplesOf = (file: string): string[] =>
	[
		...readFileSync(join(repositoryRoot, file), "utf8").matchAll(
			/```typescript\s*\n([\s\S]*?)```/g,
		),
	].map((match) => match[1] ?? "");

const exampleWith = (examples: string[], text: string): string => {
	const example = examples.find((block) => block.includes(text));
	if (example === undefined) {
		throw new Error(`No example contains: ${text}`);
	}
	return example;
};

/** Compiles the files with the types of Express and returns the errors. */
const typeErrors = (files: Record<string, string>): string => {
	const directory = mkdtempSync(join(repositoryRoot, ".kizuna-doc-example-"));
	try {
		for (const [name, source] of Object.entries(files)) {
			const file = join(directory, name);
			mkdirSync(dirname(file), { recursive: true });
			writeFileSync(file, source);
		}
		const { stdout, stderr } = spawnSync(
			process.execPath,
			[
				join(repositoryRoot, "node_modules", "typescript", "bin", "tsc"),
				"--ignoreConfig",
				"--pretty",
				"false",
				"--module",
				"esnext",
				"--moduleResolution",
				"bundler",
				"--noEmit",
				"--skipLibCheck",
				"--strict",
				"--target",
				"esnext",
				"--types",
				"node",
				...Object.keys(files).map((name) => join(directory, name)),
			],
			{ cwd: directory, encoding: "utf8" },
		);
		return `${stdout}${stderr}`;
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
};

const expressImport = "from 'express'";

// The classes that the text around the recipe leaves to the reader.
const services = `
import { ContainerBuilder } from '@shirudo/kizuna';
class Logger {}
class RequestContext {}
class UserService {
  constructor(readonly logger: Logger, readonly context: RequestContext) {}
  async getUser(id: string) { return { id }; }
}
`;

describe("the Express recipe compiles with the types of Express", () => {
	it.each([
		"README.md",
		"docs/src/content/docs/guides/scopes.md",
	])("in %s", (file) => {
		const examples = examplesOf(file);
		const source = [
			services,
			exampleWith(examples, expressImport),
			exampleWith(examples, "const server = app.listen("),
		].join("\n");

		expect(typeErrors({ "server.ts": source })).toBe("");
	});

	it("in the agent skill", () => {
		const examples = examplesOf(
			"skills/kizuna/references/scoping-and-middleware.md",
		);

		expect(
			typeErrors({
				"lib/container.ts": exampleWith(examples, "// lib/container.ts"),
				"lib/in-flight.ts": exampleWith(examples, "// lib/in-flight.ts"),
				"server.ts": exampleWith(examples, expressImport),
			}),
		).toBe("");
	});

	it("reports an error that only the real types show", () => {
		const examples = examplesOf("README.md");
		const source = [
			services,
			exampleWith(examples, expressImport).replace(
				"String(req.params.id)",
				"req.params.id",
			),
		].join("\n");

		expect(typeErrors({ "server.ts": source })).toContain("TS2345");
	});
});
