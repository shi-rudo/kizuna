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

if (jsrJson.version !== packageJson.version) {
	const indent = jsrSource.match(/^[\t ]+(?=")/m)?.[0] ?? "\t";
	jsrJson.version = packageJson.version;

	await writeFile(
		jsrPath,
		`${JSON.stringify(jsrJson, null, indent)}\n`,
		"utf8",
	);
}

const syncedSkill = skillSource.replace(
	skillVersion,
	`library_version: "${packageJson.version}"`,
);

if (syncedSkill !== skillSource) {
	await writeFile(skillPath, syncedSkill, "utf8");
}
