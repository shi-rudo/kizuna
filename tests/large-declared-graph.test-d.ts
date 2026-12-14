import { expectTypeOf, test } from "vitest";
import {
	createApplicationBuilder,
	createPlatformBuilder,
	type ForAuthorization,
	type ForTracing,
	Probe,
	type Resource,
} from "./fixtures/large-graph";

const probe = new Probe("sync");
const platform = createPlatformBuilder(probe).build();
const builder = createApplicationBuilder(probe, platform);
const application = builder.build();

test("each key of the large graph keeps its own value type", () => {
	expectTypeOf(application.get("reservationService")).toEqualTypeOf<
		Resource<"reservationService">
	>();
	expectTypeOf(application.get("logger")).toEqualTypeOf<Resource<"logger">>();
	expectTypeOf(application.get("tracing")).toEqualTypeOf<ForTracing>();
	expectTypeOf(application.getAll("eventHandlers")).toEqualTypeOf<
		Resource<"eventHandlers">[]
	>();

	const scope = application.startScope();
	expectTypeOf(scope.get("authorization")).toEqualTypeOf<ForAuthorization>();
	expectTypeOf(scope.get("createReservation")).toEqualTypeOf<
		Resource<"createReservation">
	>();
});

test("a misspelled key fails to compile", () => {
	// @ts-expect-error The key is misspelled.
	application.get("reservationServce");

	builder.registerSingletonFactory(
		"lateReport",
		// @ts-expect-error The dependency key is misspelled.
		["reportingServce"],
		(reporting: unknown) => reporting,
	);
});

test("an injected parameter takes the type of its key", () => {
	builder.registerSingletonFactory(
		"nightlyExport",
		["exportService", "tracing"],
		(exportService, tracing) => {
			expectTypeOf(exportService).toEqualTypeOf<Resource<"exportService">>();
			expectTypeOf(tracing).toEqualTypeOf<ForTracing>();
			return exportService;
		},
	);
});

test("a single-registration lookup rejects a multi-registration key", () => {
	// @ts-expect-error eventHandlers has several registrations.
	application.get("eventHandlers");
});
