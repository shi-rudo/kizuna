import { describe, expect, it, vi } from "vitest";
import {
	ContainerBuilder,
	InvalidServiceKeyError,
	ServiceResolutionError,
} from "../src";

describe("ServiceContainerToken across two loaded copies", () => {
	it("resolves the container with the token of the other copy", async () => {
		// A second module instance stands for the CommonJS build beside the ESM one.
		const first = await import("../src");
		vi.resetModules();
		const second = await import("../src");

		const container = new first.ContainerBuilder().build();

		expect(second.ServiceContainerToken).toBe(first.ServiceContainerToken);
		expect(container.get(second.ServiceContainerToken)).toBe(container);
	});
});

describe("getAll() with a key that is not a string", () => {
	it("throws as get() does", () => {
		const container = new ContainerBuilder()
			.addSingletonFactory("1", () => "one")
			.build();
		const getAll = container.getAll.bind(container) as (
			key: unknown,
		) => unknown;

		expect(() => getAll(1)).toThrow(InvalidServiceKeyError);
	});
});

describe("a factory error that cannot be converted to a string", () => {
	const unprintable = {
		toString(): string {
			throw new Error("no string");
		},
	};

	it.each([
		["the value", unprintable],
		["its message", Object.assign(new Error(), { message: Symbol("x") })],
		[
			"its message object",
			Object.assign(new Error(), { message: unprintable }),
		],
	])("stays the cause when %s refuses it", (_, thrown) => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("service", (): never => {
				throw thrown;
			})
			.build();

		let caught: unknown;
		try {
			container.get("service");
		} catch (error) {
			caught = error;
		}

		expect(caught).toBeInstanceOf(ServiceResolutionError);
		expect((caught as ServiceResolutionError).cause).toBe(thrown);
	});
});
