import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
	ContainerBuilder,
	ContainerDisposedError,
	ServiceResolutionError,
} from "../src";
import { unhandledRejectionsOf } from "./support/unhandled-rejections";

const thrownBy = (action: () => unknown): unknown => {
	try {
		action();
	} catch (error) {
		return error;
	}
	return undefined;
};

/** A pool whose sync cleanup closes it. */
const pool = () => ({
	open: true,
	dispose(): void {
		this.open = false;
	},
});

describe("a shutdown that starts while a value is created", () => {
	it("rejects a scoped value whose factory disposes the root with dispose()", () => {
		let root: { dispose(): void } | undefined;
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", pool)
			.registerScopedFactory("repo", (current) => {
				const connection = current.get("pool");
				root?.dispose();
				return { connection };
			})
			.build();
		root = container;
		const scope = container.startScope();

		const error = thrownBy(() => scope.get("repo"));

		expect(error).toBeInstanceOf(ServiceResolutionError);
		expect((error as ServiceResolutionError).cause).toBeInstanceOf(
			ContainerDisposedError,
		);
	});

	it("rejects a scoped value whose factory starts disposeAsync() of the root", async () => {
		let root: { disposeAsync(): Promise<void> } | undefined;
		let disposal: Promise<void> = Promise.resolve();
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", pool)
			.registerScopedFactory("repo", (current) => {
				const connection = current.get("pool");
				if (root) {
					disposal = root.disposeAsync();
				}
				return { connection };
			})
			.build();
		root = container;
		const scope = container.startScope();

		const error = thrownBy(() => scope.get("repo"));
		await disposal;

		expect(error).toBeInstanceOf(ServiceResolutionError);
	});

	it("rejects the services of a multi-registration key whose factory disposes the root", () => {
		let root: { dispose(): void } | undefined;
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", pool)
			.addScopedFactory("repos", (current) => {
				const connection = current.get("pool");
				root?.dispose();
				return { connection };
			})
			.build();
		root = container;
		const scope = container.startScope();

		const error = thrownBy(() => scope.getAll("repos"));

		expect(error).toBeInstanceOf(ServiceResolutionError);
	});

	it("rejects a value whose SERVICE_CREATED listener disposes the container, and cleans it up once", () => {
		let cleanups = 0;
		let root: { dispose(): void } | undefined;
		const container = new ContainerBuilder()
			.registerSingletonFactory("a", () => ({
				dispose(): void {
					cleanups++;
				},
			}))
			.build({
				diagnostics: {
					level: "debug",
					listener: (event) => {
						if (event.code === "SERVICE_CREATED") {
							root?.dispose();
						}
					},
				},
			});
		root = container;

		const error = thrownBy(() => container.get("a"));

		expect(error).toBeInstanceOf(ContainerDisposedError);
		expect(cleanups).toBe(1);
	});

	it("rejects a value whose SERVICE_CREATED listener starts disposeAsync()", async () => {
		let cleanups = 0;
		let disposal: Promise<void> = Promise.resolve();
		let root: { disposeAsync(): Promise<void> } | undefined;
		const container = new ContainerBuilder()
			.registerSingletonFactory("a", () => ({
				async [Symbol.asyncDispose](): Promise<void> {
					cleanups++;
				},
			}))
			.build({
				diagnostics: {
					level: "debug",
					listener: (event) => {
						if (event.code === "SERVICE_CREATED" && root) {
							disposal = root.disposeAsync();
						}
					},
				},
			});
		root = container;

		const error = thrownBy(() => container.get("a"));
		await disposal;

		expect(error).toBeInstanceOf(ContainerDisposedError);
		expect(cleanups).toBe(1);
	});
});

describe("a transient factory in a scope that disposes the root", () => {
	it("returns its value to the caller, who owns it", () => {
		let root: { dispose(): void } | undefined;
		const container = new ContainerBuilder()
			.registerTransientFactory("job", () => {
				root?.dispose();
				return { id: 1 };
			})
			.build();
		root = container;
		const scope = container.startScope();

		expect(scope.get("job")).toEqual({ id: 1 });
	});
});

describe.each([
	"dispose",
	"disposeAsync",
] as const)("%s during the last transient of a mixed group", (method) => {
	it.each([
		"root",
		"scope",
	])("rejects the closed cached member in a %s", async (kind) => {
		let cleanups = 0;
		let shutdown: Promise<void> | undefined;
		const root = new ContainerBuilder()
			.addScopedFactory("batch", () => ({
				dispose() {
					cleanups++;
				},
			}))
			.addTransientFactory("batch", (current) => {
				shutdown = Promise.resolve(current[method]());
				return {};
			})
			.build({ rootScopedServices: "allow" });
		const owner = kind === "root" ? root : root.startScope();

		expect(() => owner.getAll("batch")).toThrow(ContainerDisposedError);
		await shutdown;
		await root.disposeAsync();
		expect(cleanups).toBe(1);
	});
});

it("resolves no later member of a group after a member closed the root", async () => {
	let root: { disposeAsync(): Promise<void> } | undefined;
	let shutdown: Promise<void> | undefined;
	let release: () => void = () => undefined;
	let lateMembers = 0;
	const container = new ContainerBuilder()
		.addTransientFactory("batch", () => {
			shutdown = root?.disposeAsync();
			return {};
		})
		.addSingletonFactory("batch", () => ({}))
		.addTransientFactory("batch", () => {
			lateMembers++;
			return {};
		})
		// Its slow cleanup keeps the singleton member undisposed while the
		// root closes.
		.registerSingletonFactory("holder", ["batch"], () => ({
			async [Symbol.asyncDispose](): Promise<void> {
				await new Promise<void>((resolve) => {
					release = resolve;
				});
			},
		}))
		.build();
	container.get("holder");
	const scope = container.startScope();
	lateMembers = 0;
	root = container;

	expect(() => scope.getAll("batch")).toThrow(ServiceResolutionError);
	expect(lateMembers).toBe(0);
	release();
	await shutdown;
});

describe.each([
	false,
	true,
])("scope disposal with a previously computed plan: %s", (warm) => {
	it.each([
		false,
		true,
	])("keeps the plan after root shutdown (declared lookup: %s)", async (declared) => {
		let shutdown: () => void;
		const events: string[] = [];
		const root = new ContainerBuilder()
			.registerSingletonFactory("pool", pool)
			.registerScopedFactory("connection", () => ({
				dispose() {
					events.push("connection");
				},
			}))
			.registerScopedFactory(
				"repo",
				(current) => {
					current.get("pool");
					shutdown();
					return {
						dispose() {
							events.push("repo");
						},
					};
				},
				"connection",
				...(declared ? ["pool" as const] : []),
			)
			.build();
		if (warm) {
			const first = root.startScope();
			first.get("connection");
			await first.disposeAsync();
			events.length = 0;
		}
		const scope = root.startScope();
		scope.get("connection");
		shutdown = () => root.dispose();

		const error = thrownBy(() => scope.get("repo"));
		expect(error).toBeInstanceOf(ServiceResolutionError);
		expect((error as ServiceResolutionError).cause).toBeInstanceOf(
			ContainerDisposedError,
		);
		await scope.disposeAsync();
		await scope.disposeAsync();
		expect(events).toEqual(["repo", "connection"]);
	});
});

it("keeps a sibling scope disposable while the root-closing factory is still running", async () => {
	let cleaned = false;
	let shutdown: () => void;
	let disposal: Promise<void> | undefined;
	const root = new ContainerBuilder()
		.registerSingletonFactory("pool", pool)
		.registerScopedFactory("other", () => ({
			dispose() {
				cleaned = true;
			},
		}))
		.registerScopedFactory("repo", (current) => {
			current.get("pool");
			shutdown();
			return {};
		})
		.build();
	const sibling = root.startScope();
	sibling.get("other");
	shutdown = () => {
		root.dispose();
		disposal = sibling.disposeAsync();
	};
	const scope = root.startScope();
	expect(() => scope.get("repo")).toThrow(ServiceResolutionError);
	await disposal;
	expect(cleaned).toBe(true);
	scope.dispose();
});

describe.each([
	false,
	true,
])("observed scope dependency with a warm plan: %s", (warm) => {
	it("finishes the writer before releasing its connection after root disposal", async () => {
		const events: string[] = [];
		let closeRoot: () => void;
		const root = new ContainerBuilder()
			.registerScopedFactory("connection", () => ({
				dispose() {
					events.push("release");
				},
			}))
			.registerScopedFactory("writer", (current) => {
				current.get("connection");
				closeRoot();
				return {
					async dispose() {
						await Promise.resolve();
						events.push("flush");
					},
				};
			})
			.build();
		closeRoot = () => root.dispose();
		if (warm) {
			const first = root.startScope();
			first.get("connection");
			await first.disposeAsync();
			events.length = 0;
		}
		const scope = root.startScope();
		expect(() => scope.get("writer")).toThrow(ServiceResolutionError);
		await scope.disposeAsync();
		expect(events).toEqual(["flush", "release"]);
	});
});

it("handles rejected transient Promises when getAll cannot return the group", () => {
	const fixture = fileURLToPath(
		new URL("./fixtures/discarded-group.mjs", import.meta.url),
	);
	execFileSync(process.execPath, [fixture], { stdio: "pipe" });
});

it("keeps a failed factory's lookup out of the surviving sibling's plan", () => {
	const events: string[] = [];
	let closeRoot: (() => void) | undefined;
	const root = new ContainerBuilder()
		.registerScopedFactory("connection", () => ({
			dispose() {
				events.push("connection");
			},
		}))
		.registerScopedFactory("writer", (current) => {
			if (closeRoot) {
				current.get("connection");
				closeRoot();
				throw new Error("writer failed");
			}
			return {
				dispose() {
					events.push("writer");
				},
			};
		})
		.build();
	const sibling = root.startScope();
	sibling.get("writer");
	sibling.get("connection");
	const scope = root.startScope();
	closeRoot = () => root.dispose();

	expect(() => scope.get("writer")).toThrow(ServiceResolutionError);
	sibling.dispose();
	// No dependency in this scope, so the last creation closes first.
	expect(events).toEqual(["connection", "writer"]);
	scope.dispose();
});

it.each([
	"group",
	"chain",
	"listener",
	"root",
])("handles a discarded Promise alias after shutdown (%s)", (scenario) => {
	const fixture = fileURLToPath(
		new URL("./fixtures/discarded-alias.mjs", import.meta.url),
	);
	execFileSync(process.execPath, [fixture, scenario], { stdio: "pipe" });
});

it.each([
	"dispose",
	"disposeAsync",
] as const)("ignores a caught getAll failure when a sibling starts %s", async (method) => {
	const events: string[] = [];
	let probingSibling = true;
	let lookup: () => unknown;
	let lookupError: unknown;
	let shutdown: Promise<void> | undefined;
	const root = new ContainerBuilder()
		.registerScopedFactory("connection", () => {
			lookupError = thrownBy(lookup);
			return {
				dispose() {
					events.push("release");
				},
			};
		})
		.addScopedFactory("batch", (current) => {
			if (probingSibling) return {};
			current.get("connection");
			return {
				async dispose() {
					await Promise.resolve();
					events.push("flush");
				},
			};
		})
		.addTransientFactory("batch", (current) => {
			if (probingSibling) shutdown = Promise.resolve(current[method]());
			return {};
		})
		.build();
	const sibling = root.startScope();
	lookup = () => sibling.getAll("batch");
	const scope = root.startScope();
	scope.get("connection");
	expect(lookupError).toBeInstanceOf(ContainerDisposedError);
	await shutdown;
	// Only the successful batch -> connection lookup should affect cleanup.
	probingSibling = false;
	scope.getAll("batch");
	await scope.disposeAsync();
	expect(events).toEqual(["flush", "release"]);
	await root.disposeAsync();
});

describe.each([
	"dispose",
	"disposeAsync",
] as const)("a then getter starts %s", (method) => {
	it.each([
		1, 2,
	])("cleans a plain value when read %i closes its scope", async (trigger) => {
		let reads = 0;
		let cleanups = 0;
		let shutdown: Promise<void> | undefined;
		const root = new ContainerBuilder()
			.registerScopedFactory("client", (current) => ({
				// biome-ignore lint/suspicious/noThenProperty: checking a value can run user code.
				get then() {
					if (++reads === trigger)
						shutdown = Promise.resolve(current[method]());
					return undefined;
				},
				dispose() {
					cleanups++;
				},
			}))
			.build();
		const scope = root.startScope();
		expect(() => scope.get("client")).toThrow(ContainerDisposedError);
		await shutdown;
		await scope.disposeAsync();
		expect(cleanups).toBe(1);
		await root.disposeAsync();
	});

	it("releases a pending resource when inspecting its dependency closes the scope", async () => {
		let close: (() => void) | undefined;
		let shutdown: Promise<void> | undefined;
		let releases = 0;
		const ready = Promise.withResolvers<void>();
		const root = new ContainerBuilder()
			.registerSingletonFactory("state", () => ({
				// biome-ignore lint/suspicious/noThenProperty: alias detection reads this property.
				get then() {
					close?.();
					return undefined;
				},
			}))
			.registerScopedFactory("connection", async (current) => {
				current.get("state");
				close = () => {
					close = undefined;
					shutdown = Promise.resolve(current[method]());
				};
				await ready.promise;
				return {
					dispose() {
						releases++;
					},
				};
			})
			.build();
		const scope = root.startScope();
		expect(() => scope.get("connection")).toThrow(ContainerDisposedError);
		ready.resolve();
		await shutdown;
		await new Promise((resolve) => setTimeout(resolve, 0));
		await scope.disposeAsync();
		expect(releases).toBe(1);
		await root.disposeAsync();
	});

	it("leaves a dependency to its owner when a late Promise settles to it", async () => {
		let close: (() => void) | undefined;
		let shutdown: Promise<void> | undefined;
		let cleanups = 0;
		const root = new ContainerBuilder()
			.registerSingletonFactory("pool", async () => ({
				dispose() {
					cleanups++;
				},
			}))
			.registerSingletonFactory("state", () => ({
				// biome-ignore lint/suspicious/noThenProperty: alias detection reads this property.
				get then() {
					close?.();
					return undefined;
				},
			}))
			.registerScopedFactory("connection", (current) => {
				current.get("state");
				const ready = current.get("pool");
				close = () => {
					close = undefined;
					shutdown = Promise.resolve(current[method]());
				};
				return ready.then((settled) => settled);
			})
			.build();
		await root.get("pool");
		const scope = root.startScope();

		expect(() => scope.get("connection")).toThrow(ContainerDisposedError);
		await shutdown;
		await scope.disposeAsync();
		expect(cleanups).toBe(0);
		await root.disposeAsync();
		expect(cleanups).toBe(1);
	});
});

it("preserves rejection reporting for an alias delivered before another group lookup fails", () => {
	const fixture = fileURLToPath(
		new URL("./fixtures/shared-rejection.mjs", import.meta.url),
	);
	execFileSync(process.execPath, [fixture], { stdio: "pipe" });
});

describe("shutdown during inspection of a returned Promise", () => {
	it.each([
		"creation",
		"cleanup",
	] as const)("waits for delayed %s before releasing a dependency", async (delay) => {
		const events: string[] = [];
		let close: (() => void) | undefined;
		let shutdown: Promise<void> | undefined;
		const gate = Promise.withResolvers<void>();
		const root = new ContainerBuilder()
			.registerScopedFactory("connection", () => ({
				// biome-ignore lint/suspicious/noThenProperty: inspecting this dependency starts disposal.
				get then() {
					close?.();
					return undefined;
				},
				dispose() {
					events.push("release");
				},
			}))
			.registerScopedFactory("writer", async (current) => {
				current.get("connection");
				close = () => {
					close = undefined;
					shutdown = current.disposeAsync();
				};
				if (delay === "creation") await gate.promise;
				return {
					async dispose() {
						if (delay === "cleanup") await gate.promise;
						events.push("flush");
					},
				};
			})
			.build();
		const scope = root.startScope();
		expect(() => scope.get("writer")).toThrow(ContainerDisposedError);
		await new Promise((resolve) => setTimeout(resolve, 0));
		const before = [...events];
		gate.resolve();
		await shutdown;
		expect(before).toEqual([]);
		expect(events).toEqual(["flush", "release"]);
		await root.disposeAsync();
	});

	it("reports a cleanup failure to the disposal that the getter started", async () => {
		let close: (() => void) | undefined;
		let shutdown: Promise<void> | undefined;
		const failure = new Error("flush failed");
		const root = new ContainerBuilder()
			.registerScopedFactory("connection", () => ({
				// biome-ignore lint/suspicious/noThenProperty: inspecting this dependency starts disposal.
				get then() {
					close?.();
					return undefined;
				},
			}))
			.registerScopedFactory("writer", async (current) => {
				current.get("connection");
				close = () => {
					close = undefined;
					shutdown = current.disposeAsync();
				};
				return {
					dispose() {
						throw failure;
					},
				};
			})
			.build({ rootScopedServices: "allow" });
		expect(() => root.get("writer")).toThrow(ContainerDisposedError);
		await expect(shutdown).rejects.toMatchObject({ errors: [failure] });
	});
});

describe("a container that closes while it resolves a multi-registration key", () => {
	it("rejects a group of singletons whose factory disposes the scope", () => {
		let scope: { dispose(): void } | undefined;
		const root = new ContainerBuilder()
			.addSingletonFactory("plugins", () => {
				scope?.dispose();
				return {};
			})
			.addSingletonFactory("plugins", () => ({}))
			.build();
		const current = root.startScope();
		scope = current;

		expect(thrownBy(() => current.getAll("plugins"))).toBeInstanceOf(
			ContainerDisposedError,
		);
	});

	it("observes the rejected transient of a group that the closed scope discards", async () => {
		let scope: { dispose(): void } | undefined;
		const root = new ContainerBuilder()
			.addTransientFactory("batch", async () => {
				throw new Error("earlier transient");
			})
			.addSingletonFactory("batch", () => {
				scope?.dispose();
				return {};
			})
			.build();
		const current = root.startScope();
		scope = current;
		let error: unknown;

		const unhandled = await unhandledRejectionsOf(() => {
			error = thrownBy(() => current.getAll("batch"));
		});

		expect(error).toBeInstanceOf(ContainerDisposedError);
		expect(unhandled).toEqual([]);
	});

	it("returns a group of transients whose last factory disposes the root", () => {
		const job = { id: 1 };
		const root = new ContainerBuilder()
			.addTransientFactory("jobs", () => job)
			.addTransientFactory("jobs", (current) => {
				current.dispose();
				return job;
			})
			.build();

		expect(root.getAll("jobs")).toEqual([job, job]);
	});
});

describe("a scope that closes while it resolves constructor dependencies", () => {
	it("creates no later dependency once a dependency disposed the scope", () => {
		let created = 0;
		class Report {
			constructor(
				readonly first: object,
				readonly second: object,
			) {}
		}
		const root = new ContainerBuilder()
			.registerTransientFactory("first", (current) => {
				current.dispose();
				return {};
			})
			.registerTransientFactory("second", () => {
				created++;
				return {};
			})
			.registerTransient("report", Report, ["first", "second"])
			.build();
		const scope = root.startScope();

		expect(thrownBy(() => scope.get("report"))).toBeInstanceOf(
			ContainerDisposedError,
		);
		expect(created).toBe(0);
	});
});

describe("a scoped alias whose factory starts disposeAsync() of the root", () => {
	it("observes the alias that the scope discards when the aliased Promise rejects", async () => {
		const pending = Promise.withResolvers<object>();
		let disposal: Promise<unknown> = Promise.resolve();
		let root: { disposeAsync(): Promise<void> } | undefined;
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => pending.promise)
			.registerScopedFactory("repo", (current) => {
				const connection = current.get("pool");
				if (root) {
					disposal = root.disposeAsync().catch((reason: unknown) => reason);
				}
				return connection;
			})
			.build();
		root = container;
		const scope = container.startScope();
		let error: unknown;

		const unhandled = await unhandledRejectionsOf(async () => {
			error = thrownBy(() => scope.get("repo"));
			pending.reject(new Error("pool unavailable"));
			await disposal;
		});

		expect(error).toBeInstanceOf(ServiceResolutionError);
		expect((error as ServiceResolutionError).cause).toBeInstanceOf(
			ContainerDisposedError,
		);
		expect(unhandled).toEqual([]);
	});
});
