import { copyFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// The package has "type": "module", so TypeScript reads each .d.ts file as an ES
// module, and a CommonJS file with `module: node16` or `node18` cannot import it.
// Two copies of the declarations would solve this, but their classes with private
// members and their unique symbols would be different types.
//
// Thus both formats share one set of declarations. A package.json marks the folders
// in dist as CommonJS, which both formats can import. They hold only declarations.
// Only the entry exists twice: index.d.ts for import and index.d.cts for require().
const dist = fileURLToPath(new URL("../dist", import.meta.url));

for (const entry of await readdir(dist, { withFileTypes: true })) {
	if (entry.isDirectory()) {
		await writeFile(
			join(dist, entry.name, "package.json"),
			`${JSON.stringify({ type: "commonjs" })}\n`,
		);
	}
}

await copyFile(join(dist, "index.d.ts"), join(dist, "index.d.cts"));
