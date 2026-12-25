import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
// TypeScript before 7 offers the language service as a JavaScript API. It
// reads the built declarations, as an editor of a consumer does.
const load = createRequire(import.meta.url);

const source = `
import { ContainerBuilder } from "kizuna-under-test";
class Database { query(): string { return "row"; } }
class Logger { log(): void {} }
class Repository { constructor(readonly database: Database) {} }
const base = new ContainerBuilder()
	.registerSingleton("database", Database)
	.registerSingleton("logger", Logger);
base.registerSingletonFactory("a", ["/*A*/"], () => 1);
base.registerSingletonFactory("b", ["database", "/*B*/"], () => 1);
base.registerScopedFactory("c", () => 1, "/*C*/");
base.registerScopedFactory("d", () => 1, "database", "/*D*/");
base.registerSingleton("e", Repository, ["/*E*/"]);
base.addTransientFactory("f", ["/*F*/"], () => 1);
base.registerTransientFactory("g", ["/*G*/"]);
new ContainerBuilder().borrowSingletonFrom(base.build(), "/*H*/");
`;

/** The completions at each marker, as sorted names. */
function completions(compiler: string): Record<string, string[]> {
	const ts: typeof import("typescript") = load(compiler);
	const file = join(repositoryRoot, "tests", "fixtures", "key-completions.ts");
	const markers: [string, number][] = [];
	const text = source.replace(
		/\/\*([A-Z])\*\//g,
		(_marker, name: string, offset: number) => {
			markers.push([name, offset - markers.length * 5]);
			return "";
		},
	);
	const options: import("typescript").CompilerOptions = {
		strict: true,
		target: ts.ScriptTarget.ESNext,
		module: ts.ModuleKind.ESNext,
		moduleResolution: ts.ModuleResolutionKind.Bundler,
		lib: ["lib.esnext.d.ts"],
		skipLibCheck: true,
		types: [],
		paths: {
			"kizuna-under-test": [join(repositoryRoot, "dist", "index.d.ts")],
		},
	};
	const service = ts.createLanguageService({
		getScriptFileNames: () => [file],
		getScriptVersion: () => "1",
		getScriptSnapshot: (name) =>
			name === file
				? ts.ScriptSnapshot.fromString(text)
				: ts.sys.fileExists(name)
					? ts.ScriptSnapshot.fromString(readFileSync(name, "utf8"))
					: undefined,
		getCurrentDirectory: () => repositoryRoot,
		getCompilationSettings: () => options,
		getDefaultLibFileName: (settings) => ts.getDefaultLibFilePath(settings),
		fileExists: ts.sys.fileExists,
		readFile: ts.sys.readFile,
		readDirectory: ts.sys.readDirectory,
		directoryExists: ts.sys.directoryExists,
		getDirectories: ts.sys.getDirectories,
	});
	return Object.fromEntries(
		markers.map(([name, position]) => [
			name,
			(
				service.getCompletionsAtPosition(file, position, {
					triggerCharacter: '"',
				})?.entries ?? []
			)
				.map((entry) => entry.name)
				.sort(),
		]),
	);
}

describe("completions for dependency keys", () => {
	it.each([
		"typescript-5.2",
		"typescript-5.9",
		"typescript-6",
	])("offers the registered keys in every form, and the matching keys for a constructor, with %s", (compiler) => {
		const both = ["database", "logger"];

		const offered = completions(compiler);

		// An incomplete key array can also offer "", which does no harm.
		const offering = (keys: string[]) => expect.arrayContaining(keys);
		expect(offered).toEqual({
			A: offering(both),
			B: offering(both),
			C: offering(both),
			D: offering(both),
			E: ["database"],
			F: offering(both),
			G: offering(both),
			// TypeScript 5.2 offers nothing for this call.
			H: compiler === "typescript-5.2" ? [] : offering(both),
		});
	});
});
