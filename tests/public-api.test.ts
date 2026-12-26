import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as PublicApi from "../src";

describe("public package API", () => {
	it("exports only the stable runtime surface", () => {
		expect(Object.keys(PublicApi).sort()).toEqual([
			"BuilderAlreadyBuiltError",
			"CaptiveDependencyError",
			"CircularDependencyError",
			"ContainerBuilder",
			"ContainerDisposedError",
			"ContainerValidationError",
			"DisposalError",
			"DisposalInProgressError",
			"InvalidBuildOptionsError",
			"InvalidModuleError",
			"InvalidRegistrationError",
			"InvalidScopeValuesError",
			"InvalidServiceKeyError",
			"RegistrationConflictError",
			"RegistrationKindError",
			"ScopeRequiredError",
			"ServiceContainerToken",
			"ServiceNotRegisteredError",
			"ServiceResolutionError",
			"SingletonBorrowError",
			"interfaceToken",
		]);
	});

	it("matches the export list that the packed package check expects", () => {
		const workflow = readFileSync(
			new URL("../.github/workflows/e2e.yml", import.meta.url),
			"utf8",
		);
		const list = /const expected = \[([^\]]*)\]/.exec(workflow)?.[1] ?? "";

		const expected = [...list.matchAll(/'([^']+)'/g)].map((match) => match[1]);

		expect(expected).toEqual(Object.keys(PublicApi).sort());
	});
});
