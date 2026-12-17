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
});
