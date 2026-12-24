import { execFileSync, spawnSync } from "node:child_process";
import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const fixtures = join(repositoryRoot, "tests", "fixtures");
const timeoutMs = 60_000;

// The `module` settings that each supported compiler knows. "bundler" stands for
// `module: esnext` with `moduleResolution: bundler`.
const compilers = [
	["typescript-5.2", ["node16", "nodenext", "bundler"]],
	["typescript-5.9", ["node16", "node18", "node20", "nodenext", "bundler"]],
	["typescript-6", ["node16", "node18", "node20", "nodenext", "bundler"]],
	["typescript", ["node16", "node18", "node20", "nodenext", "bundler"]],
] as const;

const programs = compilers.flatMap(([compiler, modes]) =>
	modes.map((mode) => [compiler, mode] as const),
);

// The files of one program. The package.json of its folder sets the format of
// each consumer.ts.
const programFiles = [
	["package-consumer.ts", "module/consumer.ts"],
	["package-consumer.ts", "commonjs/consumer.ts"],
	["package-exchange.mts", "package-exchange.mts"],
	["package-exchange-commonjs.cts", "package-exchange-commonjs.cts"],
] as const;

/**
 * Resolves the packed package through its `exports`, as projects with
 * `exactOptionalPropertyTypes` do.
 */
describe("a consumer of the packed package", () => {
	let directory: string;
	let installed: string;

	beforeAll(() => {
		directory = mkdtempSync(join(tmpdir(), "kizuna-consumer-"));
		execFileSync(
			"npm",
			["pack", "--ignore-scripts", "--pack-destination", directory],
			{
				cwd: repositoryRoot,
				stdio: "pipe",
				env: { ...process.env, npm_config_cache: join(directory, "cache") },
				// npm is npm.cmd on Windows, which Node starts only through a shell.
				shell: process.platform === "win32",
			},
		);
		installed = join(directory, "node_modules", "@shirudo", "kizuna");
		mkdirSync(installed, { recursive: true });
		const tarball = readdirSync(directory).find((name) =>
			name.endsWith(".tgz"),
		) as string;
		execFileSync(
			"tar",
			["-xzf", tarball, "-C", installed, "--strip-components=1"],
			{ cwd: directory },
		);
		// Deno imports only packages that a package.json lists.
		writeFileSync(
			join(directory, "package.json"),
			JSON.stringify({ dependencies: { "@shirudo/kizuna": "*" } }),
		);
		for (const type of ["module", "commonjs"]) {
			mkdirSync(join(directory, type));
			writeFileSync(
				join(directory, type, "package.json"),
				JSON.stringify({ type }),
			);
		}
		for (const [fixture, target] of programFiles) {
			copyFileSync(join(fixtures, fixture), join(directory, target));
		}
	}, timeoutMs);

	afterAll(() => {
		rmSync(directory, { recursive: true, force: true });
	});

	it.each(programs)(
		"type-checks ES module and CommonJS files with %s and module %s",
		(compiler, mode) => {
			const config = JSON.parse(
				readFileSync(join(fixtures, "tsconfig.nodenext.json"), "utf8"),
			);
			writeFileSync(
				join(directory, "tsconfig.json"),
				JSON.stringify({
					compilerOptions: {
						...config.compilerOptions,
						module: mode === "bundler" ? "esnext" : mode,
						moduleResolution:
							mode === "node18" || mode === "node20" ? "node16" : mode,
						types: [],
					},
					files: programFiles.map(([, target]) => target),
				}),
			);

			const result = spawnSync(
				process.execPath,
				[
					join(repositoryRoot, "node_modules", compiler, "bin", "tsc"),
					"-p",
					directory,
				],
				{ encoding: "utf8" },
			);

			expect(`${result.stdout}${result.stderr}`).toBe("");
			expect(result.status).toBe(0);
		},
		timeoutMs,
	);

	it(
		"runs with import and with require()",
		() => {
			// The fixture loads both formats and exchanges containers between them.
			copyFileSync(
				join(fixtures, "package-interop.mjs"),
				join(directory, "package-interop.mjs"),
			);

			const result = spawnSync(
				process.execPath,
				[join(directory, "package-interop.mjs")],
				{ encoding: "utf8" },
			);

			expect(`${result.stdout}${result.stderr}`).toBe("");
			expect(result.status).toBe(0);
		},
		timeoutMs,
	);
});
