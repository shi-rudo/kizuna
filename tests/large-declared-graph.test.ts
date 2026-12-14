import { describe, expect, it } from "vitest";
import { ContainerValidationError } from "../src";
import {
	applicationGroupKeys,
	applicationScopedKeys,
	applicationSingletonKeys,
	applicationTransientKeys,
	type CleanupMode,
	createApplicationBuilder,
	createPlatformBuilder,
	Probe,
	type Resource,
	transientKeys,
} from "./fixtures/large-graph";

const scopeCount = 3;

function buildGraph(mode: CleanupMode, maxAsyncDisposalConcurrency?: number) {
	const probe = new Probe(mode);
	const platform = createPlatformBuilder(probe).build();
	const application = createApplicationBuilder(probe, platform).build(
		maxAsyncDisposalConcurrency === undefined
			? {}
			: { maxAsyncDisposalConcurrency },
	);
	return { probe, platform, application };
}

/** Resolves every key from the root and from each request scope. */
function resolveEverything(
	application: ReturnType<typeof buildGraph>["application"],
) {
	// The job exists before its dependencies. Without the declared keys, the
	// cleanup would follow the reverse creation order and release them first.
	application.get("maintenanceJob").connect();
	for (const key of applicationSingletonKeys) {
		application.get(key);
	}
	for (const key of applicationGroupKeys) {
		application.getAll(key);
	}
	for (const key of applicationTransientKeys) {
		application.get(key);
	}
	return Array.from({ length: scopeCount }, () => {
		const scope = application.startScope();
		for (const key of applicationScopedKeys) {
			scope.get(key);
		}
		for (const key of applicationTransientKeys) {
			scope.get(key);
		}
		return scope;
	});
}

const owned = (probe: Probe) =>
	probe.created.filter((resource) => !transientKeys.has(resource.name));

/** Each pair of a consumer and a dependency that cleans up too early. */
function orderViolations(probe: Probe): string[] {
	const violations: string[] = [];
	for (const consumer of probe.created) {
		for (const dependency of consumer.deps) {
			const consumerEnd = consumer.ends[0];
			const dependencyStart = dependency.starts[0];
			if (
				consumerEnd !== undefined &&
				dependencyStart !== undefined &&
				dependencyStart < consumerEnd
			) {
				violations.push(`${consumer.name} -> ${dependency.name}`);
			}
		}
	}
	return violations;
}

const cleanupCounts = (resources: readonly Resource[]) =>
	resources.map((resource) => [resource.name, resource.starts.length]);

describe("a declared graph of about 80 registrations", () => {
	it("has 87 registrations across a platform and an application container", () => {
		const probe = new Probe("sync");
		const platformBuilder = createPlatformBuilder(probe);
		const platform = platformBuilder.build();

		const applicationBuilder = createApplicationBuilder(probe, platform);

		expect([
			platformBuilder.registrationCount,
			applicationBuilder.registrationCount,
		]).toEqual([5, 82]);
	});

	it("passes validation with no issue", () => {
		const probe = new Probe("sync");
		const platform = createPlatformBuilder(probe).build();

		const issues = createApplicationBuilder(probe, platform).validate();

		expect(issues).toEqual([]);
	});

	it("rejects a misspelled dependency key at build()", () => {
		const probe = new Probe("sync");
		const platform = createPlatformBuilder(probe).build();
		const builder = createApplicationBuilder(
			probe,
			platform,
		).registerSingletonFactory(
			"lateReport",
			["reportingServce" as "reportingService"],
			(reporting) => reporting,
		);

		const issues = catchValidation(() => builder.build());

		expect(issues).toEqual([
			expect.objectContaining({
				code: "MISSING_DEPENDENCY",
				serviceKey: "lateReport",
				dependencyKey: "reportingServce",
			}),
		]);
	});

	it("reports a cycle through the graph", () => {
		const probe = new Probe("sync");
		const platform = createPlatformBuilder(probe).build();
		const builder = createApplicationBuilder(probe, platform)
			.registerSingletonFactory(
				"ledger",
				["settlement" as "pool"],
				(settlement) => settlement,
			)
			.registerSingletonFactory(
				"settlement",
				["ledger", "paymentService"],
				(ledger) => ledger,
			);

		const issues = catchValidation(() => builder.build());

		expect(issues.map((issue) => issue.code)).toEqual(["CIRCULAR_DEPENDENCY"]);
	});

	it("reports a singleton that captures a request-scoped service", () => {
		const probe = new Probe("sync");
		const platform = createPlatformBuilder(probe).build();
		const builder = createApplicationBuilder(
			probe,
			platform,
		).registerSingletonFactory(
			"nightlyReport",
			["reportingService", "unitOfWork"],
			(reporting, unitOfWork) => [reporting, unitOfWork],
		);

		const issues = catchValidation(() => builder.build());

		expect(issues).toEqual([
			expect.objectContaining({
				code: "CAPTIVE_DEPENDENCY",
				serviceKey: "nightlyReport",
			}),
		]);
	});
});

describe.each([
	["dispose()", "sync", undefined],
	["disposeAsync()", "async", undefined],
	["disposeAsync() with at most 4 cleanups at a time", "async", 4],
] as const)("cleanup of the declared graph with %s", (_, mode, limit) => {
	const dispose = async (container: {
		dispose(): void;
		disposeAsync(): Promise<void>;
	}) => {
		if (mode === "sync") {
			container.dispose();
		} else {
			await container.disposeAsync();
		}
	};

	it("cleans up every owned value once and no transient value", async () => {
		const { probe, platform, application } = buildGraph(mode, limit);
		const scopes = resolveEverything(application);

		for (const scope of scopes) {
			await dispose(scope);
		}
		await dispose(application);
		await dispose(platform);

		expect(cleanupCounts(owned(probe))).toEqual(
			owned(probe).map((resource) => [resource.name, 1]),
		);
		expect(
			probe.created
				.filter((resource) => transientKeys.has(resource.name))
				.every((resource) => resource.starts.length === 0),
		).toBe(true);
	});

	// Kizuna orders the cleanup inside one container. Across containers, the
	// application closes each scope before the root, and the root before the
	// platform that it borrows from.
	it("cleans up each consumer before the values it received", async () => {
		const { probe, platform, application } = buildGraph(mode, limit);
		const scopes = resolveEverything(application);

		for (const scope of scopes) {
			await dispose(scope);
		}
		await dispose(application);
		await dispose(platform);

		expect(orderViolations(probe)).toEqual([]);
	});

	it("leaves the borrowed singletons to the platform", async () => {
		const { probe, platform, application } = buildGraph(mode, limit);
		const scopes = resolveEverything(application);
		const borrowed = probe.created.filter((resource) =>
			["clock", "logger", "metrics"].includes(resource.name),
		);

		for (const scope of scopes) {
			await dispose(scope);
		}
		await dispose(application);
		const afterApplication = cleanupCounts(borrowed);
		await dispose(platform);

		expect([afterApplication, cleanupCounts(borrowed)]).toEqual([
			borrowed.map((resource) => [resource.name, 0]),
			borrowed.map((resource) => [resource.name, 1]),
		]);
	});
});

describe("async cleanup of the declared graph", () => {
	const disposeAll = async (limit?: number) => {
		const { probe, platform, application } = buildGraph("async", limit);
		const scopes = resolveEverything(application);
		for (const scope of scopes) {
			await scope.disposeAsync();
		}
		await application.disposeAsync();
		await platform.disposeAsync();
		return probe.maxRunning;
	};

	it("runs more than 4 cleanups at a time without a limit", async () => {
		expect(await disposeAll()).toBeGreaterThan(4);
	});

	it("runs at most 4 cleanups at a time with a limit of 4", async () => {
		expect(await disposeAll(4)).toBeLessThanOrEqual(4);
	});
});

function catchValidation(build: () => unknown) {
	try {
		build();
	} catch (error) {
		if (error instanceof ContainerValidationError) {
			return error.issues;
		}
		throw error;
	}
	throw new Error("build() passed validation");
}
