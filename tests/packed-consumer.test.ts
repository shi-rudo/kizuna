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

// TypeScript 5.2 cannot require() an ES module under NodeNext, so only the
// releases from 5.8 on check a CommonJS project.
const consumers = [
	["typescript-5.2", "module"],
	["typescript-5.9", "module"],
	["typescript-5.9", "commonjs"],
	["typescript-6", "module"],
	["typescript-6", "commonjs"],
	["typescript", "module"],
	["typescript", "commonjs"],
] as const;

/**
 * Resolves the packed package through its `exports`, as a NodeNext project
 * with `exactOptionalPropertyTypes` does.
 */
describe("a NodeNext consumer of the packed package", () => {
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
		copyFileSync(
			join(fixtures, "package-consumer.ts"),
			join(directory, "consumer.ts"),
		);
		const config = JSON.parse(
			readFileSync(join(fixtures, "tsconfig.nodenext.json"), "utf8"),
		);
		writeFileSync(
			join(directory, "tsconfig.json"),
			JSON.stringify({
				compilerOptions: { ...config.compilerOptions, types: [] },
				files: ["consumer.ts"],
			}),
		);
	}, timeoutMs);

	afterAll(() => {
		rmSync(directory, { recursive: true, force: true });
	});

	it.each(consumers)(
		"type-checks with %s in a %s project",
		(compiler, type) => {
			writeFileSync(join(directory, "package.json"), JSON.stringify({ type }));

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
});
