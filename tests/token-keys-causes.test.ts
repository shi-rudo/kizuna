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
		// Other versions of the package find the token under this key.
		expect(Symbol.keyFor(first.ServiceContainerToken)).toBe(
			"@shirudo/kizuna.ServiceContainer",
		);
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
		expect(() => getAll(1)).toThrow("Service keys must be strings");
	});
});

describe("a factory error that cannot be converted to a string", () => {
	const unprintable = {
		toString(): string {
			throw new Error("no string");
		},
	};

	it.each([
		["the value", unprintable, "(no message)"],
		[
			"its message",
			Object.assign(new Error(), { message: Symbol("x") }),
			"Symbol(x)",
		],
		[
			"its message object",
			Object.assign(new Error(), { message: unprintable }),
			"(no message)",
		],
	])("stays the cause when %s refuses it", (_, thrown, text) => {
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
		expect((caught as ServiceResolutionError).message).toBe(
			`Failed to resolve service service: ${text}`,
		);
	});
});
