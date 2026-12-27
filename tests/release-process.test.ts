import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const readText = (relativePath: string) =>
	readFileSync(new URL(relativePath, import.meta.url), "utf8");

const readJson = (relativePath: string) => JSON.parse(readText(relativePath));

const semVerPattern =
	/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

const skillPath = join("skills", "kizuna", "SKILL.md");

/** Runs the check in a temporary repository whose package version is 2.3.0. */
function withVersionRoot(check: (root: string) => void): void {
	const root = mkdtempSync(join(tmpdir(), "kizuna-version-"));

	try {
		mkdirSync(join(root, "skills", "kizuna"), { recursive: true });
		writeFileSync(
			join(root, "package.json"),
			JSON.stringify({ name: "@shirudo/kizuna", version: "2.3.0" }),
		);
		check(root);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}

function syncVersion(root: string): void {
	const script = fileURLToPath(
		new URL("../scripts/sync-version.mjs", import.meta.url),
	);
	execFileSync(process.execPath, [script], { cwd: root, stdio: "pipe" });
}

describe("Release process", () => {
	it("uses a valid Semantic Version", () => {
		const pkg = readJson("../package.json");

		expect(pkg.version).toMatch(semVerPattern);
	});

	it("configures Changesets for the public package", () => {
		const config = readJson("../.changeset/config.json");

		expect(config).toMatchObject({
			changelog: "@changesets/cli/changelog",
			commit: false,
			access: "public",
			baseBranch: "main",
		});
	});

	it("keeps release entries directly below the changelog heading", () => {
		const lines = readText("../CHANGELOG.md")
			.split("\n")
			.filter((line) => line.trim().length > 0);

		expect(lines[0]).toBe("# Changelog");
		expect(lines[1]).toMatch(/^## /);
	});

	it("matches the package version to the configured release channel", () => {
		const pkg = readJson("../package.json");
		const prereleaseUrl = new URL("../.changeset/pre.json", import.meta.url);

		if (!existsSync(prereleaseUrl)) {
			expect(pkg.version).not.toContain("-");
			return;
		}

		const prerelease = JSON.parse(readFileSync(prereleaseUrl, "utf8"));
		const initialVersion = prerelease.initialVersions[pkg.name];

		// "exit" stands until the next version step, which removes the file.
		expect(["pre", "exit"]).toContain(prerelease.mode);
		expect(prerelease.tag).toBe("rc");
		expect(initialVersion).toMatch(semVerPattern);
		expect(pkg.version).toMatch(/-rc\.(0|[1-9]\d*)$/);
	});

	// The release pull request and `pnpm release` check the format of jsr.json.
	it("changes only the version in jsr.json", () => {
		const jsr = readText("../jsr.json");
		const { version } = JSON.parse(jsr);

		withVersionRoot((root) => {
			writeFileSync(join(root, "jsr.json"), jsr);
			writeFileSync(join(root, skillPath), readText(`../${skillPath}`));
			syncVersion(root);

			expect(readFileSync(join(root, "jsr.json"), "utf8")).toBe(
				jsr.replace(`"version": "${version}"`, '"version": "2.3.0"'),
			);
		});
	});

	it("provides explicit version and release commands", () => {
		const pkg = readJson("../package.json");

		expect(pkg.devDependencies["@changesets/cli"]).toBeDefined();
		expect(pkg.scripts).toMatchObject({
			changeset: "changeset",
			"sync-version": "node scripts/sync-version.mjs",
			"version-packages": "changeset version && pnpm sync-version",
			release:
				"pnpm build && pnpm check && pnpm test run && node scripts/publish-package.mjs",
		});
	});

	it("requires TypeScript 5.2 or newer for TypeScript consumers", () => {
		const pkg = readJson("../package.json");

		expect(pkg.peerDependencies).toMatchObject({
			typescript: ">=5.2.0",
		});
	});

	it.each([
		"2.2.0",
		"2.3.0",
	])("synchronizes jsr.json at %s and the skill without changing other fields", (jsrVersion) => {
		withVersionRoot((root) => {
			const skill = (version: string) =>
				`---\nname: kizuna\nlibrary_version: "${version}"\n---\n\nUse \`library_version\` 2.2.0.\n`;
			writeFileSync(
				join(root, "jsr.json"),
				`${JSON.stringify({ name: "@shirudo/kizuna", version: jsrVersion, exports: "./mod.ts" }, null, 4)}\n`,
			);
			writeFileSync(join(root, skillPath), skill("2.2.0"));

			syncVersion(root);

			expect(JSON.parse(readFileSync(join(root, "jsr.json"), "utf8"))).toEqual({
				name: "@shirudo/kizuna",
				version: "2.3.0",
				exports: "./mod.ts",
			});
			expect(readFileSync(join(root, skillPath), "utf8")).toBe(skill("2.3.0"));
		});
	});

	it("rejects a skill without a version and changes no file", () => {
		withVersionRoot((root) => {
			const jsr = JSON.stringify({ version: "2.2.0" });
			writeFileSync(join(root, "jsr.json"), jsr);
			writeFileSync(join(root, skillPath), "---\nname: kizuna\n---\n");

			expect(() => syncVersion(root)).toThrow(
				"skills/kizuna/SKILL.md must contain a library_version.",
			);
			expect(readFileSync(join(root, "jsr.json"), "utf8")).toBe(jsr);
		});
	});

	it("creates version pull requests and publishes releases with npm OIDC", () => {
		const workflow = readText("../.github/workflows/release.yml");

		expect(workflow).toContain("workflow_dispatch:");
		expect(workflow).toContain("uses: changesets/action@");
		expect(workflow).toContain("version: pnpm version-packages");
		expect(workflow).toContain("publish: pnpm release");
		expect(workflow).toContain("id-token: write");
		expect(workflow).toContain("run: node scripts/verify-release.mjs");
		expect(workflow).toContain(
			"PUBLISHED: $" + "{{ steps.changesets.outputs.published }}",
		);
		expect(workflow).toContain(
			"PUBLISHED_PACKAGES: $" +
				"{{ steps.changesets.outputs.publishedPackages }}",
		);
	});

	it("verifies npm only after a publication attempt", () => {
		const workflow = readText("../.github/workflows/release.yml");

		expect(workflow).toContain(
			[
				"      - name: Verify npm release state",
				"        if: steps.changesets.outputs.hasChangesets == 'false'",
				"        run: node scripts/verify-release.mjs",
			].join("\n"),
		);
	});

	it("explains how to run CI on a release pull request that the workflow opened", () => {
		const guide = readText("../docs/releases.md");

		expect(guide).toContain(
			"A pull request that the workflow opens does not start CI.",
		);
		expect(guide).toContain("Close the pull request and open it again");
		expect(guide).toContain("Approve and run");
	});

	it("binds the npm identity to a protected GitHub environment", () => {
		const workflow = readText("../.github/workflows/release.yml");
		const guide = readText("../docs/releases.md");

		expect(workflow).toContain("    environment:\n      name: npm");
		expect(workflow).toContain("if: github.ref == 'refs/heads/main'");
		expect(guide).toContain("- Environment: `npm`");
		expect(guide).toContain("allows only the `main` branch");
	});

	it("documents publication targets, npm setup, and emergency recovery", () => {
		const guide = readText("../docs/releases.md");

		expect(guide).toContain("The automated publication target is npm only.");
		expect(guide).toContain("JSR is not an automated publication target");
		expect(guide).toContain("Workflow filename: `release.yml`");
		expect(guide).toContain("Allowed action: `npm publish`");
		expect(guide).toContain("## Emergency publication");
		expect(guide).toContain(
			'npm view "@shirudo/kizuna@$release_version" version',
		);
		expect(guide).toContain("npm view @shirudo/kizuna dist-tags");
	});
});
