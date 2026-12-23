import { describe, expect, it } from "vitest";
import {
	ContainerBuilder,
	ContainerDisposedError,
	ServiceResolutionError,
} from "../src";
import { unhandledRejectionsOf } from "./support/unhandled-rejections";

class Connection {
	closed = false;

	[Symbol.dispose](): void {
		this.closed = true;
	}
}

class Repository {
	constructor(
		readonly connection: Connection,
		readonly settings: unknown,
	) {}
}

const captureError = (action: () => unknown): unknown => {
	try {
		action();
	} catch (error) {
		return error;
	}
	throw new Error("Expected the action to throw");
};

const failingFactory = (): never => {
	throw new Error("settings unavailable");
};

describe("a failed resolution does not clean up transient values", () => {
	it("leaves the value of an earlier transient getAll() entry to nobody", () => {
		const connections: Connection[] = [];
		const container = new ContainerBuilder()
			.addTransientFactory("handlers", () => {
				const connection = new Connection();
				connections.push(connection);
				return connection;
			})
			.addTransientFactory("handlers", failingFactory)
			.build();

		const error = captureError(() => container.getAll("handlers"));
		container.dispose();

		expect(error).toBeInstanceOf(ServiceResolutionError);
		expect(connections).toHaveLength(1);
		expect(connections[0]?.closed).toBe(false);
	});

	it("keeps a shared value that an earlier transient getAll() entry returned", () => {
		const container = new ContainerBuilder()
			.registerSingleton("connection", Connection)
			.addTransientFactory("handlers", (current) => current.get("connection"))
			.addTransientFactory("handlers", failingFactory)
			.build();

		captureError(() => container.getAll("handlers"));
		const connection = container.get("connection");

		expect(connection.closed).toBe(false);
		container.dispose();
		expect(connection.closed).toBe(true);
	});

	it("leaves an earlier transient constructor dependency to nobody", () => {
		const connections: Connection[] = [];
		const container = new ContainerBuilder()
			.registerTransientFactory("connection", () => {
				const connection = new Connection();
				connections.push(connection);
				return connection;
			})
			.registerSingletonFactory("settings", failingFactory)
			.registerSingleton("repository", Repository, ["connection", "settings"])
			.build();

		const error = captureError(() => container.get("repository"));
		container.dispose();

		expect(error).toBeInstanceOf(ServiceResolutionError);
		expect(connections).toHaveLength(1);
		expect(connections[0]?.closed).toBe(false);
	});

	it("leaves a transient constructor dependency to nobody when the container closes during the resolution", () => {
		const connections: Connection[] = [];
		const container = new ContainerBuilder()
			.registerTransientFactory("connection", () => {
				const connection = new Connection();
				connections.push(connection);
				return connection;
			})
			.registerTransientFactory("settings", (current) => {
				current.dispose();
				return {};
			})
			.registerSingleton("repository", Repository, ["connection", "settings"])
			.build();

		const error = captureError(() => container.get("repository"));

		expect(error).toBeInstanceOf(ContainerDisposedError);
		expect(connections).toHaveLength(1);
		expect(connections[0]?.closed).toBe(false);
	});
});

it("does not start a lazy thenable from a discarded group", async () => {
	let started = false;
	const root = new ContainerBuilder()
		.addTransientFactory("jobs", () => ({
			// biome-ignore lint/suspicious/noThenProperty: a lazy query starts on then()
			then() {
				started = true;
			},
		}))
		.addTransientFactory("jobs", failingFactory)
		.build();

	expect(() => root.getAll("jobs")).toThrow(ServiceResolutionError);
	root.dispose();
	await Promise.resolve();
	expect(started).toBe(false);
});

it("leaves a delivered transient Promise and its rejection to the caller", async () => {
	const job = Promise.withResolvers<never>();
	const root = new ContainerBuilder()
		.addScopedFactory("jobs", () => ({}))
		.addTransientFactory("jobs", () => job.promise)
		.build({ rootScopedServices: "allow" });
	const [, result] = root.getAll("jobs");

	expect(result).toBe(job.promise);
	job.reject(new Error("job failed"));
	await expect(result).rejects.toThrow("job failed");
	await root.disposeAsync();
});

it("retries a rejected cached alias after a later group member failed", async () => {
	const pending = Promise.withResolvers<string>();
	let attempts = 0;
	const root = new ContainerBuilder()
		.registerSingletonFactory("pool", () =>
			++attempts === 1 ? pending.promise : Promise.resolve("ready"),
		)
		.addSingletonFactory("jobs", ["pool"], (pool) => pool)
		.addTransientFactory("jobs", () => {
			if (attempts === 1) throw new Error("group failed");
			return {};
		})
		.build();

	const unhandled = await unhandledRejectionsOf(() => {
		expect(() => root.getAll("jobs")).toThrow(ServiceResolutionError);
		pending.reject(new Error("first attempt"));
	});

	// The failed lookup discarded the alias, so its rejection is observed.
	expect(unhandled).toEqual([]);
	await expect(root.getAll("jobs")[0]).resolves.toBe("ready");
	expect(attempts).toBe(2);
	await root.disposeAsync();
});

describe("the Promises of a multi-registration key whose resolution fails", () => {
	it("observes the rejected Promise of a transient member that no caller receives", async () => {
		const container = new ContainerBuilder()
			.addTransientFactory("batch", async () => {
				throw new Error("first member");
			})
			.addTransientFactory("batch", () => {
				throw new Error("second member");
			})
			.build();
		let error: unknown;

		const unhandled = await unhandledRejectionsOf(() => {
			error = captureError(() => container.getAll("batch"));
		});

		expect(error).toBeInstanceOf(ServiceResolutionError);
		expect(unhandled).toEqual([]);
	});

	it("leaves the rejection of a cached member to the caller that received it before", async () => {
		const pending = Promise.withResolvers<object>();
		let failing = false;
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => pending.promise)
			.addSingletonFactory("batch", ["pool"], (pool) => pool)
			.addTransientFactory("batch", () => {
				if (failing) {
					throw new Error("member failed");
				}
				return {};
			})
			.build();
		const rejection = new Error("pool unavailable");
		let error: unknown;

		const unhandled = await unhandledRejectionsOf(() => {
			container.startScope().getAll("batch");
			failing = true;
			error = captureError(() => container.startScope().getAll("batch"));
			pending.reject(rejection);
		});

		expect(error).toBeInstanceOf(ServiceResolutionError);
		expect(unhandled).toEqual([rejection]);
	});
});
