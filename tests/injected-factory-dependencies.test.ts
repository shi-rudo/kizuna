import { describe, expect, it } from "vitest";
import { ContainerBuilder } from "../src/api/container-builder";
import { ContainerValidationError } from "../src/api/validation";
import { CaptiveDependencyError } from "../src/core/errors";

class Repository {}
class Gateway {}
class RequestContext {}

class BookingService {
	constructor(
		readonly repository: Repository,
		readonly gateway: Gateway,
	) {}
}

describe("factory with injected dependencies", () => {
	it("passes the resolved values in key order and not the container", () => {
		const received: unknown[][] = [];
		const container = new ContainerBuilder()
			.registerSingleton("repository", Repository)
			.registerSingleton("gateway", Gateway)
			.registerSingletonFactory(
				"booking",
				["repository", "gateway"],
				(...values) => {
					received.push(values);
					return new BookingService(values[0], values[1]);
				},
			)
			.build();

		const booking = container.get("booking");

		expect(received).toEqual([
			[container.get("repository"), container.get("gateway")],
		]);
		expect(booking.repository).toBe(container.get("repository"));
		expect(booking.gateway).toBe(container.get("gateway"));
	});

	it("calls a factory with no keys without arguments", () => {
		const received: unknown[][] = [];
		const container = new ContainerBuilder()
			.registerTransientFactory("value", [], (...values) => {
				received.push(values);
				return 1;
			})
			.build();

		expect(container.get("value")).toBe(1);
		expect(received).toEqual([[]]);
	});

	it("reports a missing key statically", () => {
		const builder = new ContainerBuilder().registerSingletonFactory(
			"consumer",
			["missing" as never],
			() => ({}),
		);

		expect(builder.validate()).toContainEqual(
			expect.objectContaining({
				code: "MISSING_DEPENDENCY",
				dependencyKey: "missing",
				path: ["consumer", "missing"],
				serviceKey: "consumer",
			}),
		);
		expect(() => builder.build()).toThrow(ContainerValidationError);
	});

	it("reports a cycle statically", () => {
		const issues = new ContainerBuilder()
			.registerSingletonFactory("first", ["second" as never], () => ({}))
			.registerSingletonFactory("second", ["first"], () => ({}))
			.validate();

		expect(issues).toContainEqual(
			expect.objectContaining({
				code: "CIRCULAR_DEPENDENCY",
				path: ["first", "second", "first"],
				serviceKey: "first",
			}),
		);
	});

	it("reports a captive dependency statically", () => {
		const issues = new ContainerBuilder()
			.registerScoped("context", RequestContext)
			.registerTransientFactory("bridge", ["context"], (context) => context)
			.registerSingletonFactory("consumer", ["bridge"], (bridge) => bridge)
			.validate();

		expect(issues).toContainEqual(
			expect.objectContaining({
				code: "CAPTIVE_DEPENDENCY",
				dependencyKey: "context",
				path: ["consumer", "bridge", "context"],
				serviceKey: "consumer",
			}),
		);
	});

	it("rejects a scoped value for a singleton factory at runtime", () => {
		const container = new ContainerBuilder()
			.registerScoped("context", RequestContext)
			.registerSingletonFactory("consumer", ["context"], (context) => context)
			.build({ validation: "deferred" });

		expect(() => container.startScope().get("consumer")).toThrow(
			CaptiveDependencyError,
		);
	});

	it("uses the keys for disposal order", () => {
		const events: string[] = [];
		const container = new ContainerBuilder()
			.registerSingletonFactory("dependency", () => ({
				dispose: () => events.push("dependency"),
			}))
			.registerSingletonFactory("consumer", ["dependency"], (dependency) => ({
				dependency,
				dispose: () => events.push("consumer"),
			}))
			.build();

		container.get("consumer");
		container.dispose();

		expect(events).toEqual(["consumer", "dependency"]);
	});

	it("passes all services of a multi-registration key as an array", () => {
		const container = new ContainerBuilder()
			.addSingleton("handlers", Repository)
			.addSingleton("handlers", Gateway)
			.registerSingletonFactory("router", ["handlers"], (handlers) => ({
				handlers,
			}))
			.build();

		expect(container.get("router").handlers).toEqual(
			container.getAll("handlers"),
		);
		expect(container.get("router").handlers).toHaveLength(2);
	});

	it("passes the Promise of an async dependency and supports an async factory", async () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("config", async () => ({ url: "db://" }))
			.registerSingletonFactory("client", ["config"], async (config) => ({
				url: (await config).url,
			}))
			.build();

		const client = container.get("client");

		expect(client).toBeInstanceOf(Promise);
		await expect(client).resolves.toEqual({ url: "db://" });
	});

	it("resolves the values of a scoped factory from its scope", () => {
		const container = new ContainerBuilder()
			.registerScoped("context", RequestContext)
			.registerScopedFactory("handler", ["context"], (context) => ({
				context,
			}))
			.build();
		const scope = container.startScope();

		expect(scope.get("handler").context).toBe(scope.get("context"));
		expect(scope.get("handler")).toBe(scope.get("handler"));
	});

	it("creates a new value for each transient request", () => {
		const container = new ContainerBuilder()
			.registerSingleton("repository", Repository)
			.registerTransientFactory("view", ["repository"], (repository) => ({
				repository,
			}))
			.build();

		expect(container.get("view")).not.toBe(container.get("view"));
		expect(container.get("view").repository).toBe(container.get("repository"));
	});

	it("supports the form for every add*Factory method", () => {
		const container = new ContainerBuilder()
			.registerSingleton("repository", Repository)
			.addSingletonFactory("views", ["repository"], (repository) => ({
				repository,
				kind: "singleton",
			}))
			.addScopedFactory("views", ["repository"], (repository) => ({
				repository,
				kind: "scoped",
			}))
			.addTransientFactory("views", ["repository"], (repository) => ({
				repository,
				kind: "transient",
			}))
			.build();
		const shared = container.get("repository");

		expect(container.startScope().getAll("views")).toEqual([
			{ repository: shared, kind: "singleton" },
			{ repository: shared, kind: "scoped" },
			{ repository: shared, kind: "transient" },
		]);
	});

	it("records the keys of an add*Factory registration for validation", () => {
		const issues = new ContainerBuilder()
			.addSingletonFactory("views", ["missing" as never], () => ({}))
			.validate();

		expect(issues).toContainEqual(
			expect.objectContaining({
				code: "MISSING_DEPENDENCY",
				dependencyKey: "missing",
				serviceKey: "views",
			}),
		);
	});

	it.each([
		undefined,
		null,
		42,
		"",
		"   ",
	])("rejects the invalid key %s at registration time", (dependencyKey) => {
		const register = () =>
			new ContainerBuilder().registerSingletonFactory(
				"consumer",
				["valid" as never, dependencyKey as never],
				() => ({}),
			);

		expect(register).toThrow(
			expect.objectContaining({
				message:
					"Dependency at index 1 for service 'consumer' must be a non-empty string",
				code: "INVALID_SERVICE_KEY",
			}),
		);
	});
});

describe("factory with injected dependencies, called from JavaScript", () => {
	// Plain JavaScript callers can mix the two forms. A cast stands in for them.
	const untyped = () =>
		new ContainerBuilder() as unknown as Record<
			string,
			(...args: unknown[]) => unknown
		>;

	it("rejects a key after the factory at registration", () => {
		const builder = untyped();

		const register = () =>
			builder.registerSingletonFactory("service", ["a"], () => ({}), "b");

		expect(register).toThrow(TypeError);
	});

	it("rejects a value that is not a function at registration", () => {
		const builder = untyped();

		const register = () =>
			builder.registerSingletonFactory("service", ["a"], "b");

		expect(register).toThrow(TypeError);
	});

	it("rejects a key array without a factory at registration", () => {
		const builder = untyped();

		const register = () => builder.registerSingletonFactory("service", ["a"]);

		expect(register).toThrow(TypeError);
	});
});
