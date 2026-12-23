import { describe, expect, it } from "vitest";
import {
	ContainerBuilder,
	InvalidRegistrationError,
	InvalidServiceKeyError,
	interfaceToken,
} from "../src";

class Logger {}
class Database {}
class Repository {
	readonly received: unknown[];
	constructor(...received: unknown[]) {
		this.received = received;
	}
}

const token = interfaceToken<Repository>()("repository");

/** Each class registration method, called as JavaScript calls it. */
const methods = [
	["registerSingleton", "repository"],
	["registerScoped", "repository"],
	["registerTransient", "repository"],
	["registerSingletonInterface", token],
	["registerScopedInterface", token],
	["registerTransientInterface", token],
	["addSingleton", "repository"],
	["addScoped", "repository"],
	["addTransient", "repository"],
] as const;

type UncheckedBuilder = {
	[K in (typeof methods)[number][0]]: (
		key: unknown,
		serviceType: unknown,
		...rest: unknown[]
	) => ContainerBuilder;
};

function base() {
	return new ContainerBuilder()
		.registerSingleton("logger", Logger)
		.registerSingleton("database", Database);
}

function register(
	method: (typeof methods)[number][0],
	key: unknown,
	...rest: unknown[]
) {
	return (base() as unknown as UncheckedBuilder)[method](
		key,
		Repository,
		...rest,
	);
}

function servicesOf(method: string, builder: ContainerBuilder): unknown[] {
	const scope = builder.build().startScope() as unknown as {
		get(key: string): unknown;
		getAll(key: string): Repository[];
	};
	return method.startsWith("add")
		? scope.getAll("repository")[0].received
		: (scope.get("repository") as Repository).received;
}

describe("the key array of a class registration", () => {
	it.each(methods)("%s passes the services in key order", (method, key) => {
		const values = servicesOf(
			method,
			register(method, key, ["database", "logger"]),
		);

		expect(values).toEqual([expect.any(Database), expect.any(Logger)]);
		expect(values[0]).toBeInstanceOf(Database);
		expect(values[1]).toBeInstanceOf(Logger);
	});

	it.each(methods)("%s needs no array without dependencies", (method, key) => {
		expect(servicesOf(method, register(method, key))).toEqual([]);
		expect(servicesOf(method, register(method, key, []))).toEqual([]);
		expect(servicesOf(method, register(method, key, undefined))).toEqual([]);
	});

	it.each(
		methods,
	)("%s rejects keys outside of one array at registration", (method, key) => {
		for (const rest of [
			["logger"],
			["database", "logger"],
			[["database"], "logger"],
			[["database"], ["logger"]],
			[{ 0: "database", length: 1 }],
			[null],
		]) {
			expect(() => register(method, key, ...rest)).toThrow(
				InvalidRegistrationError,
			);
		}
		expect(() => register(method, key, "logger")).toThrow(
			"Service 'repository' needs its dependency keys in one array",
		);
	});

	it.each(methods)("%s rejects an invalid key in the array", (method, key) => {
		expect(() => register(method, key, ["logger", ""])).toThrow(
			InvalidServiceKeyError,
		);
	});

	it.each(methods)("%s rejects a hole in the array", (method, key) => {
		// biome-ignore lint/suspicious/noSparseArray: the hole is the case
		expect(() => register(method, key, [, "logger"])).toThrow(
			"Dependency at index 0 for service 'repository' must be a non-empty string",
		);
	});

	it.each([
		"registerSingletonFactory",
		"registerScopedFactory",
		"registerTransientFactory",
		"addSingletonFactory",
		"addScopedFactory",
		"addTransientFactory",
	] as const)("%s rejects a hole in its key array", (method) => {
		const builder = base() as unknown as Record<
			string,
			(...args: unknown[]) => unknown
		>;

		expect(() =>
			// biome-ignore lint/suspicious/noSparseArray: the hole is the case
			builder[method]("repository", ["logger", , "database"], () => ({})),
		).toThrow(InvalidServiceKeyError);
	});

	it("reads the array only during the registration", () => {
		const keys = ["logger"];
		const builder = register("registerSingleton", "repository", keys);
		keys[0] = "missing";
		keys.push("database");

		expect(servicesOf("registerSingleton", builder)).toEqual([
			expect.any(Logger),
		]);
	});

	it("reports a missing key of the array at build()", () => {
		const issues = register("registerSingleton", "repository", [
			"logger",
			"cache",
		]).validate();

		expect(issues).toMatchObject([
			{
				code: "MISSING_DEPENDENCY",
				serviceKey: "repository",
				dependencyKey: "cache",
			},
		]);
	});
});
