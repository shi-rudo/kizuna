import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const root = process.cwd();
const packagePath = resolve(root, "package.json");
const jsrPath = resolve(root, "jsr.json");
const skillPath = resolve(root, "skills/kizuna/SKILL.md");

const [packageSource, jsrSource, skillSource] = await Promise.all([
	readFile(packagePath, "utf8"),
	readFile(jsrPath, "utf8"),
	readFile(skillPath, "utf8"),
]);

const packageJson = JSON.parse(packageSource);
const jsrJson = JSON.parse(jsrSource);

if (
	typeof packageJson.version !== "string" ||
	packageJson.version.length === 0
) {
	throw new Error("package.json must contain a version.");
}

const skillVersion = /^library_version: .*$/m;

if (!skillVersion.test(skillSource)) {
	throw new Error("skills/kizuna/SKILL.md must contain a library_version.");
}

// Replaces only the version, so that the file keeps its format. JSON.stringify()
// writes each array entry on its own line, which the format check rejects.
if (jsrJson.version !== packageJson.version) {
	const syncedJsr = jsrSource.replace(
		/^([\t ]*"version":\s*)"[^"]*"/m,
		(_match, name) => `${name}${JSON.stringify(packageJson.version)}`,
	);

	if (JSON.parse(syncedJsr).version !== packageJson.version) {
		throw new Error("jsr.json must contain a version on its own line.");
	}

	await writeFile(jsrPath, syncedJsr, "utf8");
}

const syncedSkill = skillSource.replace(
	skillVersion,
	`library_version: "${packageJson.version}"`,
);

if (syncedSkill !== skillSource) {
	await writeFile(skillPath, syncedSkill, "utf8");
}
