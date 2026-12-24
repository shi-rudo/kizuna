import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const approvedNode24Revisions: Record<string, string> = {
	"actions/checkout": "3d3c42e5aac5ba805825da76410c181273ba90b1",
	"actions/deploy-pages": "368f82528645a54fb793d4d04e342629a3f51346",
	"actions/setup-node": "820762786026740c76f36085b0efc47a31fe5020",
	"changesets/action": "a45c4d594aa4e2c509dc14a9f2b3b67ba3780d0d",
	"denoland/setup-deno": "22d081ff2d3a40755e97629de92e3bcbfa7cf2ed",
	"oven-sh/setup-bun": "0c5077e51419868618aeaa5fe8019c62421857d6",
	"pnpm/action-setup": "0977fd99725f1db4007ccb2928dbb4e90d06cc86",
	"actions/upload-artifact": "cf430e030ddbb5b0abf93d22962f4752f3646cd9",
	"withastro/action": "a8b97df764791eb61fbf3338ef713b0e61ae05c5",
};

const workflowDirectory = new URL("../.github/workflows/", import.meta.url);
const workflowFiles = readdirSync(workflowDirectory).filter(
	(file) => file.endsWith(".yml") || file.endsWith(".yaml"),
);

describe("GitHub Actions workflows", () => {
	it("pins every action to an approved Node 24 revision", () => {
		for (const file of workflowFiles) {
			const workflow = readFileSync(new URL(file, workflowDirectory), "utf8");
			const actions = workflow.matchAll(
				/^\s*uses:\s+([^/\s]+\/[^@\s]+)@([^\s#]+)/gm,
			);

			for (const [, action, revision] of actions) {
				expect(revision, `${file}: ${action}`).toMatch(/^[0-9a-f]{40}$/);
				expect(revision, `${file}: ${action}`).toBe(
					approvedNode24Revisions[action],
				);
			}
		}
	});

	it("limits the default token of every workflow", () => {
		for (const file of workflowFiles) {
			const workflow = readFileSync(new URL(file, workflowDirectory), "utf8");

			expect(workflow, file).toMatch(/^permissions:$/m);
		}
		for (const file of ["ci.yml", "e2e.yml"]) {
			const workflow = readFileSync(new URL(file, workflowDirectory), "utf8");

			expect(workflow, file).toMatch(/^permissions:\n {2}contents: read\n\n/m);
		}
	});

	it("pins the version of every scaffolder", () => {
		for (const file of workflowFiles) {
			const workflow = readFileSync(new URL(file, workflowDirectory), "utf8");

			for (const [, scaffolder] of workflow.matchAll(
				/\bpnpm (?:create|dlx) (\S+)/g,
			)) {
				expect(scaffolder, file).toMatch(/.@\d+\.\d+\.\d+$/);
			}
		}
	});

	it("uses packageManager as the single pnpm version source", () => {
		const pkg = JSON.parse(
			readFileSync(new URL("../package.json", import.meta.url), "utf8"),
		);

		expect(pkg.packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+$/);

		for (const file of workflowFiles) {
			const workflow = readFileSync(new URL(file, workflowDirectory), "utf8");

			expect(workflow, file).not.toMatch(
				/uses:\s+pnpm\/action-setup@[^\n]+\n\s+with:\n\s+version:/,
			);
		}
	});

	it("writes only the packed tarball name to the E2E environment", () => {
		const workflow = readFileSync(
			new URL("e2e.yml", workflowDirectory),
			"utf8",
		);

		expect(workflow).toContain(
			"PKG_PATH=$(pnpm pack --json | jq -r '.filename')",
		);
		expect(workflow).toContain(
			'echo "PKG_FILE=$(basename "$PKG_PATH")" >> "$GITHUB_ENV"',
		);
	});
});
