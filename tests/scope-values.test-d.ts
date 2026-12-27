import { expectTypeOf, test } from "vitest";
import {
	ContainerBuilder,
	type InterfaceToken,
	interfaceToken,
	type RootServiceContainer,
	type ScopeArguments,
	type ScopeOptions,
	type ServiceContainer,
} from "../src/api/index.js";

interface Request {
	readonly url: string;
}
interface Logger {
	log(message: string): void;
}
declare const currentRequest: Request;
declare const sharedLogger: Logger;

const CurrentRequest = interfaceToken<Request>()("request");
const Tenant = interfaceToken<string>()("tenant");

class Handler {
	constructor(
		readonly request: Request,
		readonly logger: Logger,
	) {}
}

const builder = () =>
	new ContainerBuilder()
		.registerSingletonFactory("logger", () => sharedLogger)
		.declareScopeValue(CurrentRequest)
		.registerScoped("handler", Handler, ["request", "logger"])
		.registerScopedFactory("url", ["request"], (current) => current.url)
		.addSingletonFactory("plugins", () => sharedLogger)
		.addSingletonFactory("plugins", () => 1);

test("a declared scope value is a typed service", () => {
	const scope = builder()
		.build()
		.startScope({ values: { request: currentRequest } });

	expectTypeOf(scope.get("request")).toEqualTypeOf<Request>();
	expectTypeOf(scope.get(CurrentRequest)).toEqualTypeOf<Request>();
	expectTypeOf(scope.get("url")).toEqualTypeOf<string>();
	expectTypeOf(scope.get("handler")).toEqualTypeOf<Handler>();
});

test("startScope() and runInScope() need each declared value", () => {
	const root = builder().build();

	expectTypeOf(
		root.runInScope(async (scope) => scope.get("url"), {
			values: { request: currentRequest },
		}),
	).toEqualTypeOf<Promise<string>>();
	// @ts-expect-error The scope needs a value for "request".
	root.startScope();
	// @ts-expect-error The scope needs a value for "request".
	root.startScope({ values: {} });
	// @ts-expect-error The value has another type.
	root.startScope({ values: { request: 1 } });
	root.startScope({
		// @ts-expect-error No scope value has the key "reqest".
		values: { request: currentRequest, reqest: currentRequest },
	});
	// @ts-expect-error The scope needs a value for "request".
	root.runInScope((scope) => scope.get("url"));
	// @ts-expect-error The options need the values.
	root.startScope({});
	// @ts-expect-error A nested scope needs its own values.
	root.startScope({ values: { request: currentRequest } }).startScope();
});

test("a container without declared values starts a scope as before", () => {
	const root = new ContainerBuilder()
		.registerScopedFactory("id", () => 1)
		.build();

	expectTypeOf(root.startScope().get("id")).toEqualTypeOf<number>();
	expectTypeOf(root.startScope({}).get("id")).toEqualTypeOf<number>();
	expectTypeOf(root.runInScope((scope) => scope.get("id"))).toEqualTypeOf<
		Promise<number>
	>();
});

test("code that needs only a part of the registry still accepts it", () => {
	const readsLogger = (container: ServiceContainer<{ logger: Logger }>) =>
		container.get("logger");
	const module = (above: ContainerBuilder<{ logger: Logger }>) =>
		above.registerSingletonFactory("clock", () => 1);
	const root = builder().include(module).build();

	readsLogger(root);
	readsLogger(root.startScope({ values: { request: currentRequest } }));
	builder().registerScopedFactory("viaHelper", readsLogger);
	const lent: RootServiceContainer<{ logger: Logger }> = root;
	new ContainerBuilder().borrowSingletonFrom(lent, "logger");
	const needsMore = (container: ServiceContainer<{ clock: number }>) =>
		container;
	// @ts-expect-error The container has no "clock".
	needsMore(builder().build());
	// @ts-expect-error The module keeps the values that the builder declared.
	root.startScope();
});

test("a module can declare a scope value of its own", () => {
	const tenants = (above: ContainerBuilder<{ logger: Logger }>) =>
		above
			.declareScopeValue(Tenant)
			.registerScopedFactory("tenantUrl", ["tenant"], (tenant) => tenant);
	const root = builder().include(tenants).build();

	expectTypeOf(
		root
			.startScope({ values: { request: currentRequest, tenant: "a" } })
			.get("tenantUrl"),
	).toEqualTypeOf<string>();
	// @ts-expect-error The scope needs the value of the module too.
	root.startScope({ values: { request: currentRequest } });
});

test("a middleware can name the options of a container", () => {
	const root = builder().build();
	type Registry =
		typeof root extends ServiceContainer<infer TRegistry> ? TRegistry : never;

	const options: ScopeOptions<Registry> = {
		values: { request: currentRequest },
	};
	root.startScope(options);
	expectTypeOf(options.values.request).toEqualTypeOf<Request>();
	// @ts-expect-error The options need the values.
	const empty: ScopeOptions<Registry> = {};
	void empty;
});

test("a declared key needs a token with one fixed key", () => {
	const wide = "a" as InterfaceToken<Request, "a" | "b">;
	// @ts-expect-error The call declares one key.
	new ContainerBuilder().declareScopeValue(wide);
	// @ts-expect-error A plain key has no type for the value.
	new ContainerBuilder().declareScopeValue("request");
});

test("a scope value is no Promise", () => {
	const Pending = interfaceToken<Promise<Request>>()("pending");
	const root = new ContainerBuilder().declareScopeValue(Pending).build();

	// @ts-expect-error The scope cannot tell who owns what a Promise gives.
	root.startScope({ values: { pending: Promise.resolve(currentRequest) } });
});

test("a generic helper passes the options of its caller on", () => {
	const start = <TRegistry extends Record<string, any>>(
		container: ServiceContainer<TRegistry>,
		...options: ScopeArguments<TRegistry>
	) => container.startScope(...options);

	start(builder().build(), { values: { request: currentRequest } });
	start(new ContainerBuilder().build());
	// @ts-expect-error The scope needs a value for "request".
	start(builder().build(), {});
	// @ts-expect-error The scope needs its options.
	start(builder().build());
});

test("a container without a known registry starts a scope without options", () => {
	const scopes = (
		container: ServiceContainer<any>,
		root: RootServiceContainer<any>,
	) => [
		container.startScope(),
		root.startScope(),
		container.runInScope(() => 1),
		container.startScope({ values: { request: currentRequest } }),
	];
	void scopes;
});

test("a container without declared values starts a scope as before", () => {
	const root = new ContainerBuilder()
		.registerScopedFactory("id", () => 1)
		.build();

	expectTypeOf(root.startScope().get("id")).toEqualTypeOf<number>();
	expectTypeOf(root.startScope({}).get("id")).toEqualTypeOf<number>();
	expectTypeOf(root.runInScope((scope) => scope.get("id"))).toEqualTypeOf<
		Promise<number>
	>();
});

test("code that needs only a part of the registry still accepts it", () => {
	const readsLogger = (container: ServiceContainer<{ logger: Logger }>) =>
		container.get("logger");
	const module = (above: ContainerBuilder<{ logger: Logger }>) =>
		above.registerSingletonFactory("clock", () => 1);
	const root = builder().include(module).build();

	readsLogger(root);
	readsLogger(root.startScope({ values: { request: currentRequest } }));
	builder().registerScopedFactory("viaHelper", readsLogger);
	const lent: RootServiceContainer<{ logger: Logger }> = root;
	new ContainerBuilder().borrowSingletonFrom(lent, "logger");
	const needsMore = (container: ServiceContainer<{ clock: number }>) =>
		container;
	// @ts-expect-error The container has no "clock".
	needsMore(builder().build());
	// @ts-expect-error The module keeps the values that the builder declared.
	root.startScope();
});

test("a module can declare a scope value of its own", () => {
	const tenants = (above: ContainerBuilder<{ logger: Logger }>) =>
		above
			.declareScopeValue(Tenant)
			.registerScopedFactory("tenantUrl", ["tenant"], (tenant) => tenant);
	const root = builder().include(tenants).build();

	expectTypeOf(
		root
			.startScope({ values: { request: currentRequest, tenant: "a" } })
			.get("tenantUrl"),
	).toEqualTypeOf<string>();
	// @ts-expect-error The scope needs the value of the module too.
	root.startScope({ values: { request: currentRequest } });
});

test("a middleware can name the options of a container", () => {
	const root = builder().build();
	type Registry =
		typeof root extends ServiceContainer<infer TRegistry> ? TRegistry : never;

	const options: ScopeOptions<Registry> = {
		values: { request: currentRequest },
	};
	root.startScope(options);
	expectTypeOf(options.values.request).toEqualTypeOf<Request>();
	// @ts-expect-error The options need the values.
	const empty: ScopeOptions<Registry> = {};
	void empty;
});

test("a declared key needs a token with one fixed key", () => {
	const wide = "a" as InterfaceToken<Request, "a" | "b">;
	// @ts-expect-error The call declares one key.
	new ContainerBuilder().declareScopeValue(wide);
	// @ts-expect-error A plain key has no type for the value.
	new ContainerBuilder().declareScopeValue("request");
});

test("a scope value is no Promise", () => {
	const Pending = interfaceToken<Promise<Request>>()("pending");
	const root = new ContainerBuilder().declareScopeValue(Pending).build();

	// @ts-expect-error The scope cannot tell who owns what a Promise gives.
	root.startScope({ values: { pending: Promise.resolve(currentRequest) } });
});

test("a generic helper takes the options of its caller", () => {
	const start = <TRegistry extends Record<string, any>>(
		container: ServiceContainer<TRegistry>,
		options: ScopeOptions<TRegistry>,
	) => container.startScope(options);

	start(builder().build(), { values: { request: currentRequest } });
	start(new ContainerBuilder().build(), {});
	// @ts-expect-error The scope needs a value for "request".
	start(builder().build(), {});
	// @ts-expect-error The scope needs its options.
	start(builder().build(), undefined);
});

test("a container without declared values accepts none", () => {
	const root = new ContainerBuilder()
		.registerSingletonFactory("id", () => 1)
		.build();

	root.startScope();
	root.startScope({ values: {} });
	// @ts-expect-error Nothing declares "request".
	root.startScope({ values: { request: currentRequest } });
	// @ts-expect-error Nothing declares "request".
	root.runInScope(() => 1, { values: { request: currentRequest } });
});

test("a value is no Promise, also in a union", () => {
	const root = new ContainerBuilder()
		.declareScopeValue(interfaceToken<Request | Promise<Request>>()("either"))
		.build();

	root.startScope({ values: { either: currentRequest } });
	root.startScope({
		// @ts-expect-error A scope rejects a Promise.
		values: { either: Promise.resolve(currentRequest) },
	});
});

test("a container fits a registry with unknown services", () => {
	const container = new ContainerBuilder()
		.registerSingletonFactory("id", () => 1)
		.build();

	const root: RootServiceContainer<Record<string, unknown>> = container;
	const base: ServiceContainer<Record<string, unknown>> = container;
	const scope: ServiceContainer<Record<string, unknown>> =
		container.startScope();
	expectTypeOf(root).not.toBeAny();
	expectTypeOf(base).not.toBeAny();
	expectTypeOf(scope).not.toBeAny();
});

test("a container with a scope value fits a registry with unknown services", () => {
	const container = new ContainerBuilder()
		.declareScopeValue(interfaceToken<string>()("tenant"))
		.build();

	const root: RootServiceContainer<Record<string, unknown>> = container;
	const scope: ServiceContainer<Record<string, unknown>> = container.startScope(
		{ values: { tenant: "a" } },
	);
	expectTypeOf(root).not.toBeAny();
	expectTypeOf(scope).not.toBeAny();
});
