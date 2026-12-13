import { describe, expect, it } from "vitest";
import {
	ContainerBuilder,
	ContainerDisposedError,
	ServiceResolutionError,
} from "../src";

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
