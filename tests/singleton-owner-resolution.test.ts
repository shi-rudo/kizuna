import { describe, expect, it } from "vitest";
import {
	CaptiveDependencyError,
	CircularDependencyError,
	ContainerBuilder,
	ContainerDisposedError,
	ServiceContainerToken,
} from "../src";

class RequestContext {}

class OrderService {
	constructor(readonly context: RequestContext) {}
}

const captureError = (action: () => unknown): unknown => {
	try {
		action();
	} catch (error) {
		return error;
	}
	throw new Error("Expected the action to throw");
};

const captureRejection = async (action: Promise<unknown>): Promise<unknown> => {
	try {
		await action;
	} catch (error) {
		return error;
	}
	throw new Error("Expected the Promise to reject");
};

describe("a singleton that resolves a scoped service", () => {
	it("is rejected when a scope resolves the singleton first", () => {
		const root = new ContainerBuilder()
			.registerScopedFactory("requestContext", () => new RequestContext())
			.registerSingletonFactory(
				"orderService",
				(container) => new OrderService(container.get("requestContext")),
			)
			.build();
		const scope = root.startScope();

		const error = captureError(() => scope.get("orderService"));

		expect(error).toBeInstanceOf(CaptiveDependencyError);
		expect(error).toMatchObject({
			code: "CAPTIVE_DEPENDENCY",
			chain: ["orderService", "requestContext"],
		});
	});

	it("is rejected when the root resolves the singleton first", () => {
		const root = new ContainerBuilder()
			.registerScopedFactory("requestContext", () => new RequestContext())
			.registerSingletonFactory(
				"orderService",
				(container) => new OrderService(container.get("requestContext")),
			)
			.build();

		const error = captureError(() => root.get("orderService"));

		expect(error).toBeInstanceOf(CaptiveDependencyError);
	});

	it("is rejected when the singleton uses a resolver that it kept", () => {
		const root = new ContainerBuilder()
			.registerScopedFactory("requestContext", () => new RequestContext())
			.registerSingletonFactory("bus", (container) => ({
				currentContext: () => container.get("requestContext"),
			}))
			.build();
		const bus = root.startScope().get("bus");

		const error = captureError(() => bus.currentContext());

		expect(error).toBeInstanceOf(CaptiveDependencyError);
		expect(error).toMatchObject({ chain: ["requestContext"] });
	});

	it("is rejected through the resolver that ServiceContainerToken returns", () => {
		const root = new ContainerBuilder()
			.registerScopedFactory("requestContext", () => new RequestContext())
			.registerSingletonFactory("bus", (container) => ({
				resolver: container.get(ServiceContainerToken),
			}))
			.build();
		const bus = root.startScope().get("bus");

		const error = captureError(() => bus.resolver.get("requestContext"));

		expect(error).toBeInstanceOf(CaptiveDependencyError);
	});

	it("is rejected through a transient service that the singleton resolves", () => {
		const root = new ContainerBuilder()
			.registerScopedFactory("requestContext", () => new RequestContext())
			.registerTransientFactory("unitOfWork", (container) => ({
				context: container.get("requestContext"),
			}))
			.registerSingletonFactory("orderService", (container) => ({
				unitOfWork: container.get("unitOfWork"),
			}))
			.build();
		const scope = root.startScope();

		const error = captureError(() => scope.get("orderService"));

		expect(error).toBeInstanceOf(CaptiveDependencyError);
		expect(error).toMatchObject({
			chain: ["orderService", "unitOfWork", "requestContext"],
		});
	});

	it("is rejected after an await in an async singleton factory", async () => {
		const root = new ContainerBuilder()
			.registerScopedFactory("requestContext", () => new RequestContext())
			.registerSingletonFactory("orderService", async (container) => {
				await Promise.resolve();
				return new OrderService(container.get("requestContext"));
			})
			.build();
		const scope = root.startScope();

		const error = await captureRejection(scope.get("orderService"));

		expect(error).toBeInstanceOf(CaptiveDependencyError);
	});

	it("is rejected for a declared constructor dependency when validation is deferred", () => {
		const root = new ContainerBuilder()
			.registerScoped("requestContext", RequestContext)
			.registerSingleton("orderService", OrderService, ["requestContext"])
			.build({ validation: "deferred" });
		const scope = root.startScope();

		const error = captureError(() => scope.get("orderService"));

		expect(error).toBeInstanceOf(CaptiveDependencyError);
	});

	it("is rejected for a singleton of a multi-registration key that a scope resolves", () => {
		const root = new ContainerBuilder()
			.registerScopedFactory("requestContext", () => new RequestContext())
			.addSingletonFactory("handlers", (container) => ({
				context: container.get("requestContext"),
			}))
			.build();
		const scope = root.startScope();

		const error = captureError(() => scope.getAll("handlers"));

		expect(error).toBeInstanceOf(CaptiveDependencyError);
		expect(error).toMatchObject({ chain: ["handlers", "requestContext"] });
	});

	it("is rejected for a singleton of a multi-registration key that also holds a transient service", () => {
		const root = new ContainerBuilder()
			.registerScopedFactory("requestContext", () => new RequestContext())
			.addSingletonFactory("handlers", (container) => ({
				context: container.get("requestContext"),
			}))
			.addTransientFactory("handlers", () => ({}))
			.build();
		const scope = root.startScope();

		const error = captureError(() => scope.getAll("handlers"));

		expect(error).toBeInstanceOf(CaptiveDependencyError);
		expect(error).toMatchObject({ chain: ["handlers", "requestContext"] });
	});

	it("is rejected for a multi-registration key that holds a scoped service", () => {
		const root = new ContainerBuilder()
			.addSingletonFactory("handlers", () => ({ name: "audit" }))
			.addScopedFactory("handlers", () => ({ name: "request" }))
			.registerSingletonFactory("dispatcher", (container) => ({
				handlers: container.getAll("handlers"),
			}))
			.build();
		const scope = root.startScope();

		const error = captureError(() => scope.get("dispatcher"));

		expect(error).toBeInstanceOf(CaptiveDependencyError);
		expect(error).toMatchObject({ chain: ["dispatcher", "handlers"] });
	});
});

describe("the resolver of a singleton factory", () => {
	it("is the same for a singleton that a scope resolves first and one that the root resolves first", () => {
		const root = new ContainerBuilder()
			.registerSingletonFactory("first", (container) => ({ container }))
			.registerSingletonFactory("second", (container) => ({ container }))
			.build();
		const scope = root.startScope();

		const first = scope.get("first");
		const second = root.get("second");

		expect(first.container).toBe(second.container);
		expect(first.container).not.toBe(scope);
	});

	it("returns itself for ServiceContainerToken", () => {
		const root = new ContainerBuilder()
			.registerSingletonFactory("bus", (container) => ({
				container,
				self: container.get(ServiceContainerToken),
			}))
			.build();

		const bus = root.startScope().get("bus");

		expect(bus.self).toBe(bus.container);
	});

	it("still resolves services after the scope that resolved the singleton first is disposed", () => {
		const root = new ContainerBuilder()
			.registerSingletonFactory("config", () => ({ region: "eu" }))
			.registerSingletonFactory("bus", (container) => ({
				region: () => container.get("config").region,
			}))
			.build();
		const scope = root.startScope();
		const bus = scope.get("bus");
		scope.dispose();

		const region = bus.region();

		expect(region).toBe("eu");
	});

	it("gives a transient service of a singleton the same resolver", () => {
		const root = new ContainerBuilder()
			.registerTransientFactory("helper", (container) => ({ container }))
			.registerSingletonFactory("bus", (container) => ({
				container,
				helper: container.get("helper"),
			}))
			.build();

		const bus = root.startScope().get("bus");

		expect(bus.helper.container).toBe(bus.container);
	});

	it("starts a scope that resolves scoped services", () => {
		const root = new ContainerBuilder()
			.registerScopedFactory("requestContext", () => new RequestContext())
			.registerSingletonFactory("jobRunner", (container) => ({
				run: () => container.startScope().get("requestContext"),
			}))
			.build();
		const jobRunner = root.startScope().get("jobRunner");

		const context = jobRunner.run();

		expect(context).toBeInstanceOf(RequestContext);
	});

	it("rejects a lookup after the root is disposed", () => {
		const root = new ContainerBuilder()
			.registerSingletonFactory("config", () => ({ region: "eu" }))
			.registerSingletonFactory("bus", (container) => ({
				region: () => container.get("config").region,
			}))
			.build();
		const bus = root.get("bus");
		root.dispose();

		const error = captureError(() => bus.region());

		expect(error).toBeInstanceOf(ContainerDisposedError);
	});

	it("disposes the root when a singleton that a scope resolved calls dispose() on it", () => {
		const root = new ContainerBuilder()
			.registerSingletonFactory("supervisor", (container) => ({
				shutDown: () => container.dispose(),
			}))
			.build();
		const supervisor = root.startScope().get("supervisor");

		supervisor.shutDown();

		expect(captureError(() => root.get("supervisor"))).toBeInstanceOf(
			ContainerDisposedError,
		);
	});
});

describe("a singleton factory that resolves its own singleton again", () => {
	it("fails as a cycle before the factory runs a second time, also through another container", () => {
		let factoryCalls = 0;
		const root = new ContainerBuilder()
			.registerSingletonFactory("service", () => {
				factoryCalls++;
				return { inner: root.get("service") };
			})
			.build();
		const scope = root.startScope();

		const error = captureError(() => scope.get("service"));

		expect(error).toBeInstanceOf(CircularDependencyError);
		expect(error).toMatchObject({ chain: ["service", "service"] });
		expect(factoryCalls).toBe(1);
	});
});

describe("a multi-registration key that is resolved again while one of its services is created", () => {
	it("fails as a cycle before a singleton factory runs a second time", () => {
		let factoryCalls = 0;
		const root = new ContainerBuilder()
			.addSingletonFactory("handlers", (container) => {
				factoryCalls++;
				return { others: container.getAll("handlers") };
			})
			.build();
		const scope = root.startScope();

		const error = captureError(() => scope.getAll("handlers"));

		expect(error).toBeInstanceOf(CircularDependencyError);
		expect(factoryCalls).toBe(1);
	});

	it("fails as a cycle before a singleton factory runs a second time when the key also holds a transient service", () => {
		let factoryCalls = 0;
		const root = new ContainerBuilder()
			.addSingletonFactory("handlers", (container) => {
				factoryCalls++;
				return { others: container.getAll("handlers") };
			})
			.addTransientFactory("handlers", () => ({}))
			.build();
		const scope = root.startScope();

		const error = captureError(() => scope.getAll("handlers"));

		expect(error).toBeInstanceOf(CircularDependencyError);
		expect(factoryCalls).toBe(1);
	});

	it("resolves in another scope when the key holds no singleton", () => {
		let depth = 0;
		const root = new ContainerBuilder()
			.addScopedFactory("handlers", () => {
				depth++;
				const nested = depth < 2 ? root.startScope().getAll("handlers") : [];
				return { nested };
			})
			.build();
		const scope = root.startScope();

		const handlers = scope.getAll("handlers");

		expect(handlers[0].nested).toHaveLength(1);
	});

	it("resolves in another scope when a transient member of a key with a singleton resolves the key again", () => {
		let depth = 0;
		const root = new ContainerBuilder()
			.addSingletonFactory("handlers", () => ({ nested: [] as unknown[] }))
			.addTransientFactory("handlers", () => {
				depth++;
				const nested = depth < 2 ? root.startScope().getAll("handlers") : [];
				return { nested };
			})
			.build();
		const scope = root.startScope();

		const handlers = scope.getAll("handlers");

		expect(handlers[1].nested).toHaveLength(2);
	});
});
