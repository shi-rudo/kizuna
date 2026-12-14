import { afterEach, describe, expect, it } from "vitest";
import { ContainerBuilder } from "../src";

let stopRecording: (() => unknown[]) | undefined;

/**
 * Records unhandled rejections in place of the other listeners until the
 * returned function restores them.
 */
const recordUnhandledRejections = (): (() => unknown[]) => {
	const others = process.listeners("unhandledRejection");
	const reasons: unknown[] = [];
	const record = (reason: unknown): void => {
		reasons.push(reason);
	};
	process.removeAllListeners("unhandledRejection");
	process.on("unhandledRejection", record);
	stopRecording = () => {
		stopRecording = undefined;
		process.off("unhandledRejection", record);
		for (const listener of others) {
			process.on("unhandledRejection", listener);
		}
		return reasons;
	};
	return stopRecording;
};

afterEach(() => {
	stopRecording?.();
});

/**
 * A Promise that a singleton returns as a plain value: its own `then` hides
 * the inherited one. Setting `failing` replaces it with a `then` that throws.
 */
const dependencyWithOwnThen = () => {
	const value = Promise.resolve("ready");
	const setThen = (then: unknown): void => {
		// biome-ignore lint/suspicious/noThenProperty: the test controls the then of a dependency
		Object.defineProperty(value, "then", {
			value: then,
			configurable: true,
		});
	};
	setThen(undefined);
	return {
		value,
		failing(): void {
			setThen(() => {
				throw new Error("then failed");
			});
		},
		restore(): void {
			setThen(undefined);
		},
	};
};

describe("an async factory with a dependency whose then throws", () => {
	it("delivers a rejection of the factory Promise to the caller only", async () => {
		const stop = recordUnhandledRejections();
		const dependency = dependencyWithOwnThen();
		const failure = new Error("connection refused");
		const container = new ContainerBuilder()
			.registerSingletonFactory("dependency", () => dependency.value)
			.registerSingletonFactory("client", ["dependency"], async () => {
				await new Promise((resolve) => setTimeout(resolve, 0));
				throw failure;
			})
			.build();
		container.get("dependency");
		dependency.failing();

		let client: Promise<unknown> | undefined;
		try {
			client = container.get("client");
		} finally {
			dependency.restore();
		}
		await expect(client).rejects.toBe(failure);
		await new Promise((resolve) => setTimeout(resolve, 5));

		expect(stop()).toEqual([]);
		await container.disposeAsync();
	});

	it("cleans up the fulfilled value with disposeAsync()", async () => {
		let cleanups = 0;
		const dependency = dependencyWithOwnThen();
		const container = new ContainerBuilder()
			.registerSingletonFactory("dependency", () => dependency.value)
			.registerSingletonFactory("client", ["dependency"], async () => ({
				dispose(): void {
					cleanups++;
				},
			}))
			.build();
		container.get("dependency");
		dependency.failing();

		let client: Promise<unknown> | undefined;
		try {
			client = container.get("client");
		} finally {
			dependency.restore();
		}
		await client;
		await container.disposeAsync();

		expect(cleanups).toBe(1);
	});
});
