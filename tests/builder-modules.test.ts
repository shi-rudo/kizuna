import { describe, expect, it } from "vitest";
import {
	BuilderAlreadyBuiltError,
	ContainerBuilder,
	InvalidModuleError,
	RegistrationConflictError,
} from "../src";

class Logger {
	log(): void {}
}

class Clock {
	now(): number {
		return 0;
	}
}

class Booking {
	constructor(
		readonly logger: Logger,
		readonly clock: Clock,
	) {}
}

const bookingModule = (
	builder: ContainerBuilder<{ logger: Logger; clock: Clock }>,
) => builder.registerSingleton("booking", Booking, ["logger", "clock"]);

describe("include()", () => {
	it("registers the services of a module and keeps the services above it", () => {
		const builder = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.registerSingleton("clock", Clock)
			.registerSingleton("extra", Clock);

		const container = builder.include(bookingModule).build();

		const booking = container.get("booking");
		expect(booking).toBeInstanceOf(Booking);
		expect(booking.logger).toBe(container.get("logger"));
		expect(container.get("extra")).toBeInstanceOf(Clock);
	});

	it("returns the builder that it received", () => {
		const builder = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.registerSingleton("clock", Clock);

		expect(builder.include(bookingModule)).toBe(builder);
	});

	it("runs a module that includes another module", () => {
		const timeModule = (builder: ContainerBuilder<{ logger: Logger }>) =>
			builder.registerSingleton("clock", Clock).include(bookingModule);

		const container = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.include(timeModule)
			.build();

		expect(container.get("booking").clock).toBe(container.get("clock"));
	});

	it("rejects a module that is not a function with INVALID_MODULE", () => {
		const builder = new ContainerBuilder();

		const call = () => builder.include(undefined as never);

		expect(call).toThrow(
			expect.objectContaining({
				code: "INVALID_MODULE",
				name: "InvalidModuleError",
			}),
		);
		expect(call).toThrow(InvalidModuleError);
		expect(call).toThrow(TypeError);
	});

	it("rejects a module that returns another builder with INVALID_MODULE", () => {
		const builder = new ContainerBuilder().registerSingleton("logger", Logger);

		const call = () =>
			builder.include(() =>
				new ContainerBuilder().registerSingleton("clock", Clock),
			);

		expect(call).toThrow(expect.objectContaining({ code: "INVALID_MODULE" }));
	});

	it("does not run a module after build()", () => {
		const builder = new ContainerBuilder();
		builder.build();
		let runs = 0;

		const call = () =>
			builder.include((current) => {
				runs++;
				return current;
			});

		expect(call).toThrow(BuilderAlreadyBuiltError);
		expect(runs).toBe(0);
	});

	it("reports a key that the module registers again with REGISTRATION_CONFLICT", () => {
		const builder = new ContainerBuilder()
			.registerSingleton("logger", Logger)
			.registerSingleton("clock", Clock)
			.registerSingleton("booking", Clock);

		const call = () => builder.include(bookingModule);

		expect(call).toThrow(RegistrationConflictError);
	});
});
