import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { assertReleaseState } from "./release-state.mjs";

const executeFile = promisify(execFile);
const wait = (milliseconds) =>
	new Promise((resolveWait) => setTimeout(resolveWait, milliseconds));

const readJson = async (path) => JSON.parse(await readFile(path, "utf8"));

/**
 * The waits between npm reads after a publication. For 1.0.0, npm needed about
 * 6 minutes to show the version and about 11 minutes to serve the package. The
 * waits grow and add up to 20 minutes.
 */
export const publicationRetryDelaysMs = Object.freeze([
	5_000,
	10_000,
	15_000,
	30_000,
	30_000,
	30_000,
	30_000,
	30_000,
	30_000,
	30_000,
	30_000,
	30_000,
	...Array(15).fill(60_000),
]);

const isDownloadable = async (url) => {
	const response = await fetch(url, {
		method: "HEAD",
		signal: AbortSignal.timeout(30_000),
	});
	return response.ok;
};

export const runVerifyCommand = async ({
	root = process.cwd(),
	published = process.env.PUBLISHED ?? "false",
	publishedPackages = process.env.PUBLISHED_PACKAGES ?? "[]",
	execute = executeFile,
	log = console.log,
	waitForRetry = wait,
	hasTarball = isDownloadable,
	retryDelaysMs = publicationRetryDelaysMs,
} = {}) => {
	const [packageJson, jsrJson] = await Promise.all([
		readJson(resolve(root, "package.json")),
		readJson(resolve(root, "jsr.json")),
	]);
	const packageName = packageJson.name;
	const packageVersion = packageJson.version;
	const workflowPublished = published === "true";
	const workflowPackages = JSON.parse(publishedPackages.trim() || "[]");

	if (
		typeof packageName !== "string" ||
		typeof packageVersion !== "string" ||
		typeof jsrJson.version !== "string"
	) {
		throw new Error("package.json and jsr.json must contain release metadata.");
	}

	if (!Array.isArray(workflowPackages)) {
		throw new Error("PUBLISHED_PACKAGES must contain a JSON array.");
	}

	const attempts = workflowPublished ? retryDelaysMs.length + 1 : 1;
	let lastError;

	for (let attempt = 1; attempt <= attempts; attempt += 1) {
		try {
			const [{ stdout: versionOutput }, { stdout: distTagsOutput }] =
				await Promise.all([
					execute(
						"npm",
						["view", `${packageName}@${packageVersion}`, "version", "--json"],
						{ cwd: root },
					),
					execute("npm", ["view", packageName, "dist-tags", "--json"], {
						cwd: root,
					}),
				]);
			const npmVersion = JSON.parse(versionOutput);
			const distTags = JSON.parse(distTagsOutput);
			const { targetDistTag } = assertReleaseState({
				packageName,
				packageVersion,
				jsrVersion: jsrJson.version,
				npmVersion,
				distTags,
				published: workflowPublished,
				publishedPackages: workflowPackages,
			});

			// npm can show a version before it serves the package. Without a
			// publication there is only one attempt, and a short npm failure must
			// not fail the workflow.
			const tarball = `https://registry.npmjs.org/${packageName}/-/${packageName.split("/").at(-1)}-${packageVersion}.tgz`;
			if (workflowPublished && !(await hasTarball(tarball))) {
				throw new Error(`npm does not serve ${tarball}.`);
			}

			log(
				`Verified ${packageName}@${packageVersion} on npm with dist-tag ${targetDistTag}.`,
			);
			return;
		} catch (error) {
			lastError = error;

			if (attempt < attempts) {
				const delayMs = retryDelaysMs[attempt - 1];
				log(
					`npm does not show or serve ${packageName}@${packageVersion} with its dist-tag yet. Checking again in ${delayMs / 1000} s.`,
				);
				await waitForRetry(delayMs);
			}
		}
	}

	throw new Error(
		`Could not verify ${packageName}@${packageVersion} on npm after ${attempts} attempt${attempts === 1 ? "" : "s"}.`,
		{ cause: lastError },
	);
};

const isMainModule =
	process.argv[1] !== undefined &&
	import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
	try {
		await runVerifyCommand();
	} catch (error) {
		console.error(error);
		process.exitCode = 1;
	}
}
