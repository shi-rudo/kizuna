import { describe, expect, it } from "vitest";
import { ContainerBuilder, type DiagnosticEvent } from "../src";

const captureError = (action: () => unknown): unknown => {
	try {
		action();
	} catch (error) {
		return error;
	}
	return undefined;
};

/**
 * Runs `action` while the prototype of a primitive has a method under `key`.
 * The method is removed again before this function returns.
 */
const withPrototypeMethod = <T>(
	prototype: object,
	key: PropertyKey,
	action: () => T,
): T => {
	Object.defineProperty(prototype, key, {
		configurable: true,
		writable: true,
		value: () => undefined,
	});
	try {
		return action();
	} finally {
		delete (prototype as Record<PropertyKey, unknown>)[key];
	}
};

describe.each([
	["null", null],
	["undefined", undefined],
] as const)("a cached %s value", (_name, value) => {
	it.each([
		"singleton",
		"scoped",
	] as const)("lets a %s be disposed with dispose()", (lifetime) => {
		const builder = new ContainerBuilder();
		const container = (
			lifetime === "singleton"
				? builder.registerSingletonFactory("value", () => value)
				: builder.registerScopedFactory("value", () => value)
		).build();
		const scope = container.startScope();
		expect(scope.get("value")).toBe(value);

		expect(captureError(() => scope.dispose())).toBeUndefined();
		expect(captureError(() => container.dispose())).toBeUndefined();
	});

	it.each([
		"singleton",
		"scoped",
	] as const)("lets a %s be disposed with disposeAsync()", async (lifetime) => {
		const builder = new ContainerBuilder();
		const container = (
			lifetime === "singleton"
				? builder.registerSingletonFactory("value", () => value)
				: builder.registerScopedFactory("value", () => value)
		).build();
		const scope = container.startScope();
		expect(scope.get("value")).toBe(value);

		await expect(scope.disposeAsync()).resolves.toBeUndefined();
		await expect(container.disposeAsync()).resolves.toBeUndefined();
	});
});

describe("a transient primitive value", () => {
	it.each([
		["null", null],
		["a number", 42],
	] as const)("reports no DISPOSABLE_TRANSIENT for %s", (_name, value) => {
		const events: DiagnosticEvent[] = [];
		const container = new ContainerBuilder()
			.registerTransientFactory("value", () => value)
			.build({
				diagnostics: { level: "warn", listener: (event) => events.push(event) },
			});

		expect(container.get("value")).toBe(value);
		expect(events.map((event) => event.code)).not.toContain(
			"DISPOSABLE_TRANSIENT",
		);
	});
});

describe("a primitive whose prototype has a method of a hook name", () => {
	it("reports no DISPOSABLE_TRANSIENT for a transient value", () => {
		const events: DiagnosticEvent[] = [];
		const container = new ContainerBuilder()
			.registerTransientFactory("flag", () => true)
			.build({
				diagnostics: { level: "warn", listener: (event) => events.push(event) },
			});

		withPrototypeMethod(Boolean.prototype, "dispose", () =>
			container.get("flag"),
		);

		expect(events.map((event) => event.code)).not.toContain(
			"DISPOSABLE_TRANSIENT",
		);
	});

	it("treats a cached value with a then method on its prototype as a plain value", () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("flag", () => true)
			.build();

		const error = withPrototypeMethod(Boolean.prototype, "then", () => {
			container.get("flag");
			return captureError(() => container.dispose());
		});

		expect(error).toBeUndefined();
	});
});
