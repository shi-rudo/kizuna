import { readdir, readFile, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// TypeScript writes a declaration file for each source file. The export map
// publishes only the entry, so a file that the entry does not reach through its
// imports is of no use to anyone. This script removes those files.
const dist = fileURLToPath(new URL("../dist", import.meta.url));
const relativeImport = /(?:from|import|import\()\s*["'](\.[^"']+)\.js["']/g;

const reached = new Set([join(dist, "index.d.ts")]);
// The set grows while the loop runs, until it holds each reachable file.
for (const file of reached) {
	for (const [, path] of (await readFile(file, "utf8")).matchAll(
		relativeImport,
	)) {
		reached.add(resolve(dirname(file), `${path}.d.ts`));
	}
}

for (const name of await readdir(dist, { recursive: true })) {
	const file = join(dist, name);
	if (file.endsWith(".d.ts") && !reached.has(file)) {
		await rm(file);
	}
}
