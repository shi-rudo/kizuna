import { describe, expect, it } from "vitest";
import {
	ContainerBuilder,
	ContainerDisposedError,
	type DiagnosticEvent,
	DisposalError,
	type ServiceContainer,
	ServiceContainerToken,
} from "../src";

class Connection {
	open = true;

	async [Symbol.asyncDispose](): Promise<void> {
		await Promise.resolve();
		this.open = false;
	}
}

class BrokenConnection {
	async [Symbol.asyncDispose](): Promise<void> {
		await Promise.resolve();
		throw new Error("release failed");
	}
}

const build = () =>
	new ContainerBuilder()
		.registerSingletonFactory("pool", () => ({ name: "pool" }))
		.registerScoped("connection", Connection)
		.build();

function buildBroken() {
	const events: DiagnosticEvent[] = [];
	const container = new ContainerBuilder()
		.registerScoped("connection", BrokenConnection)
		.build({ diagnostics: { listener: (event) => events.push(event) } });
	return { container, events };
}

describe("runInScope", () => {
	it("returns the result of the work and disposes the scope", async () => {
		let connection: Connection | undefined;

		const result = await build().runInScope((scope) => {
			connection = scope.get("connection");
			return connection.open;
		});

		expect(result).toBe(true);
		expect(connection?.open).toBe(false);
	});

	it("keeps the scope open until async work is complete", async () => {
		const openAfterWait = await build().runInScope(async (scope) => {
			const connection = scope.get("connection");
			await new Promise((resolve) => setTimeout(resolve, 5));
			return connection.open;
		});

		expect(openAfterWait).toBe(true);
	});

	it("gives each call its own scope and shares the singletons", async () => {
		const container = build();
		const read = (scope: ServiceContainer<any>) => ({
			connection: scope.get("connection"),
			pool: scope.get("pool"),
		});

		const [first, second] = await Promise.all([
			container.runInScope(read),
			container.runInScope(read),
		]);

		expect(first.connection).not.toBe(second.connection);
		expect(first.pool).toBe(second.pool);
	});

	it.each([
		[
			"throws",
			() => {
				throw new Error("work failed");
			},
		],
		["rejects", () => Promise.reject(new Error("work failed"))],
	])("disposes the scope when the work %s", async (_name, fail) => {
		let connection: Connection | undefined;

		await expect(
			build().runInScope((scope) => {
				connection = scope.get("connection");
				return fail();
			}),
		).rejects.toThrow("work failed");

		expect(connection?.open).toBe(false);
	});

	it("rejects with a DisposalError when only the cleanup fails", async () => {
		const { container, events } = buildBroken();

		const run = container.runInScope((scope) => {
			scope.get("connection");
			return "result";
		});

		await expect(run).rejects.toBeInstanceOf(DisposalError);
		// The caller receives the failure, so the listener does not.
		expect(events).toEqual([]);
	});

	it("keeps the error of the work and reports a failed cleanup to the listener", async () => {
		const { container, events } = buildBroken();
		const workError = new Error("work failed");

		await expect(
			container.runInScope((scope) => {
				scope.get("connection");
				throw workError;
			}),
		).rejects.toBe(workError);

		expect(events).toEqual([
			expect.objectContaining({
				code: "UNAWAITED_CLEANUP_FAILED",
				serviceKey: "connection",
				lifetime: "scoped",
				operation: "disposeAsync",
				error: expect.objectContaining({ message: "release failed" }),
			}),
		]);
	});

	it("rejects on a disposed container and does not run the work", async () => {
		const container = build();
		await container.disposeAsync();
		let ran = false;

		const run = container.runInScope(() => {
			ran = true;
		});

		await expect(run).rejects.toBeInstanceOf(ContainerDisposedError);
		expect(ran).toBe(false);
	});

	it("accepts work that already disposed its scope", async () => {
		await expect(
			build().runInScope(async (scope) => {
				await scope.disposeAsync();
				return "done";
			}),
		).resolves.toBe("done");
	});

	it("starts a new scope from a scope and from a singleton", async () => {
		class JobRunner {
			constructor(readonly resolver: ServiceContainer<any>) {}
			run(): Promise<Connection> {
				return this.resolver.runInScope((scope) => scope.get("connection"));
			}
		}
		const container = new ContainerBuilder()
			.registerScoped("connection", Connection)
			.registerSingletonFactory(
				"runner",
				(resolver) => new JobRunner(resolver.get(ServiceContainerToken)),
			)
			.build();
		const outer = container.startScope();

		const inner = await outer.runInScope((scope) => scope.get("connection"));
		const fromSingleton = await container.get("runner").run();

		expect(inner).not.toBe(outer.get("connection"));
		expect(outer.get("connection").open).toBe(true);
		expect(fromSingleton.open).toBe(false);
	});

	it("keeps the error of the work when the disposal fails without a DisposalError", async () => {
		const events: DiagnosticEvent[] = [];
		const container = new ContainerBuilder()
			.registerScopedFactory("db", () => ({ dispose() {} }))
			.build({ diagnostics: { listener: (event) => events.push(event) } });
		const failure = new Error("work failed");
		// This signal has no removeEventListener, so the disposal throws a TypeError.
		const signal = { aborted: false, addEventListener() {} } as never;

		await expect(
			container.runInScope((scope) => {
				scope.get("db");
				scope.disposeAsync({ signal }).catch(() => {});
				throw failure;
			}),
		).rejects.toBe(failure);
		expect(events).toEqual([]);
	});
});
