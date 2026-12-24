import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const events: string[] = [];
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

type ScopedStream = (
	produce: (
		scope: { get(key: "connection"): unknown },
		signal: AbortSignal,
	) => AsyncIterable<number>,
	options?: {
		signal?: AbortSignal;
		waitUntil?: (work: Promise<void>) => void;
	},
) => ReadableStream<number>;

/** Runs the `scopedStream` helper exactly as the skill publishes it. */
describe("the scopedStream recipe", () => {
	let directory: string;
	let scopedStream: ScopedStream;

	beforeAll(async () => {
		const markdown = readFileSync(
			join(
				repositoryRoot,
				"skills/kizuna/references/scoping-and-middleware.md",
			),
			"utf8",
		);
		const recipe =
			/```typescript\s*\n(\/\/ lib\/scoped-stream\.ts[\s\S]*?)```/.exec(
				markdown,
			)?.[1];
		if (!recipe) {
			throw new Error("Missing the scopedStream recipe");
		}

		directory = mkdtempSync(join(repositoryRoot, ".kizuna-doc-example-"));
		writeFileSync(
			join(directory, "container.ts"),
			`import { ContainerBuilder } from "../src";
export const events: string[] = [];
class Connection {
	async [Symbol.asyncDispose]() {
		events.push("released");
	}
}
export const container = new ContainerBuilder()
	.registerScoped("connection", Connection)
	.build();
`,
		);
		writeFileSync(
			join(directory, "in-flight.ts"),
			"export const track = <T>(work: Promise<T>): Promise<T> => work;\n",
		);
		writeFileSync(join(directory, "scoped-stream.ts"), recipe);

		const container = await import(join(directory, "container.ts"));
		events.length = 0;
		container.events.push = (event: string) => events.push(event);
		scopedStream = (await import(join(directory, "scoped-stream.ts")))
			.scopedStream;
	});

	afterAll(() => {
		rmSync(directory, { force: true, recursive: true });
	});

	it("releases the scope after the producer's cleanup when the client cancels a pending read", async () => {
		events.length = 0;
		const nextItem = Promise.withResolvers<void>();
		const stream = scopedStream(async function* (scope) {
			scope.get("connection");
			try {
				yield 1;
				await nextItem.promise;
				yield 2;
			} finally {
				await tick();
				events.push("close cursor");
				await tick();
				events.push("commit");
			}
		});
		const reader = stream.getReader();
		await reader.read();
		// A second read is pending, so `pull()` waits for the producer.
		const pending = reader.read();
		await tick();

		const cancelled = reader.cancel();
		nextItem.resolve();
		await Promise.all([pending, cancelled]);
		await tick();

		expect(events).toEqual(["close cursor", "commit", "released"]);
	});

	it("waits for a pending read of an iterator that does not queue return()", async () => {
		events.length = 0;
		const nextItem = Promise.withResolvers<void>();
		const stream = scopedStream((scope) => {
			scope.get("connection");
			return {
				[Symbol.asyncIterator]: () => ({
					async next() {
						await nextItem.promise;
						events.push("query");
						return { done: false as const, value: 1 };
					},
				}),
			};
		});
		const reader = stream.getReader();
		await tick();

		const cancelled = reader.cancel();
		await tick();
		nextItem.resolve();
		await cancelled;

		expect(events).toEqual(["query", "released"]);
	});

	it("aborts the signal so that a quiet producer can end", async () => {
		events.length = 0;
		const stream = scopedStream(async function* (scope, signal) {
			scope.get("connection");
			await new Promise((resolve) =>
				signal.addEventListener("abort", resolve, { once: true }),
			);
			events.push("stopped");
		});
		const reader = stream.getReader();
		await tick();

		await reader.cancel();

		expect(events).toEqual(["stopped", "released"]);
	});

	it("logs a producer failure that happens after the cancellation", async () => {
		events.length = 0;
		const logged = vi.spyOn(console, "error").mockImplementation(() => {});
		const nextItem = Promise.withResolvers<void>();
		const failure = new Error("query failed");
		// biome-ignore lint/correctness/useYield: the producer never gets to an item.
		const stream = scopedStream(async function* (scope) {
			scope.get("connection");
			await nextItem.promise;
			throw failure;
		});
		const reader = stream.getReader();
		await tick();

		const cancelled = reader.cancel();
		nextItem.resolve();
		await cancelled;

		expect(logged).toHaveBeenCalledWith(expect.any(String), failure);
		expect(events).toEqual(["released"]);
		logged.mockRestore();
	});

	it("disposes the scope when produce throws", async () => {
		events.length = 0;

		expect(() =>
			scopedStream((scope) => {
				scope.get("connection");
				throw new Error("invalid input");
			}),
		).toThrow("invalid input");
		await tick();

		expect(events).toEqual(["released"]);
	});

	it("stops the producer and disposes the scope when the request signal aborts and nobody reads the body", async () => {
		events.length = 0;
		const request = new AbortController();
		const reason = new Error("client left");
		const stream = scopedStream(
			async function* (scope, signal) {
				scope.get("connection");
				signal.addEventListener("abort", () => events.push("aborted"));
				try {
					yield 1;
					yield 2;
				} finally {
					await tick();
					events.push("rollback");
				}
			},
			{ signal: request.signal },
		);
		await tick();

		request.abort(reason);
		await expect(stream.getReader().read()).rejects.toBe(reason);
		await vi.waitFor(() => expect(events).toContain("released"));

		expect(events).toEqual(["aborted", "rollback", "released"]);
	});

	it("waits for a pending read when the request signal aborts", async () => {
		events.length = 0;
		const request = new AbortController();
		const nextItem = Promise.withResolvers<void>();
		scopedStream(
			async function* (scope) {
				scope.get("connection");
				await nextItem.promise;
				events.push("query");
				yield 1;
			},
			{ signal: request.signal },
		);
		await tick();

		request.abort();
		await tick();
		expect(events).toEqual([]);
		nextItem.resolve();
		await vi.waitFor(() => expect(events).toContain("released"));

		expect(events).toEqual(["query", "released"]);
	});

	it("creates no scope when the request signal has already aborted", async () => {
		events.length = 0;
		const produce = vi.fn(async function* () {
			yield 1;
		});

		const stream = scopedStream(produce, { signal: AbortSignal.abort() });

		expect(await stream.getReader().read()).toEqual({
			done: true,
			value: undefined,
		});
		expect(produce).not.toHaveBeenCalled();
		expect(events).toEqual([]);
	});

	it.each([
		"cancel first",
		"signal first",
	])("disposes the scope once when the signal aborts and the body is cancelled: %s", async (order) => {
		events.length = 0;
		const request = new AbortController();
		const stream = scopedStream(
			async function* (scope) {
				scope.get("connection");
				try {
					yield 1;
				} finally {
					await tick();
					events.push("rollback");
				}
			},
			{ signal: request.signal },
		);
		await tick();

		const steps = [
			() => stream.cancel("client left").catch(() => {}),
			() => request.abort("client left"),
		];
		if (order === "signal first") steps.reverse();
		await Promise.all(steps.map((step) => step()));
		await vi.waitFor(() => expect(events).toContain("released"));
		await tick();

		expect(events).toEqual(["rollback", "released"]);
	});

	it("removes its listener from the request signal when the stream ends", async () => {
		events.length = 0;
		const { signal } = new AbortController();
		const added = vi.spyOn(signal, "addEventListener");
		const removed = vi.spyOn(signal, "removeEventListener");
		const reader = scopedStream(
			async function* (scope) {
				scope.get("connection");
				yield 1;
			},
			{ signal },
		).getReader();

		while (!(await reader.read()).done);
		await tick();

		expect(added).toHaveBeenCalledOnce();
		expect(removed).toHaveBeenCalledWith("abort", added.mock.calls[0]?.[1]);
		expect(events).toEqual(["released"]);
	});

	it("logs an error from the producer's cleanup after a cancel", async () => {
		events.length = 0;
		const logged = vi.spyOn(console, "error").mockImplementation(() => {});
		const failure = new Error("rollback failed");
		const stream = scopedStream(async function* (scope) {
			scope.get("connection");
			try {
				yield 1;
			} finally {
				await Promise.reject(failure);
			}
		});
		await tick();

		await stream.cancel();

		expect(logged).toHaveBeenCalledExactlyOnceWith(expect.any(String), failure);
		expect(events).toEqual(["released"]);
		logged.mockRestore();
	});

	it("does not log the abort reason when the producer's cleanup throws it", async () => {
		events.length = 0;
		const logged = vi.spyOn(console, "error").mockImplementation(() => {});
		const stream = scopedStream(async function* (scope, signal) {
			scope.get("connection");
			try {
				yield 1;
			} finally {
				await Promise.reject(signal.reason);
			}
		});
		await tick();

		await stream.cancel();

		expect(logged).not.toHaveBeenCalled();
		expect(events).toEqual(["released"]);
		logged.mockRestore();
	});

	it("gives waitUntil a promise that settles after the disposal", async () => {
		events.length = 0;
		const reader = scopedStream(
			async function* (scope) {
				scope.get("connection");
				yield 1;
			},
			{
				waitUntil: (work) => {
					void work.then(() => events.push("work settled"));
				},
			},
		).getReader();
		await reader.read();
		await tick();

		expect(await reader.read()).toEqual({ done: true, value: undefined });
		await tick();

		expect(events).toEqual(["released", "work settled"]);
	});

	it("disposes the scope when waitUntil throws", async () => {
		events.length = 0;

		expect(() =>
			scopedStream(
				(scope) => {
					scope.get("connection");
					return (async function* () {
						yield 1;
					})();
				},
				{
					waitUntil: () => {
						throw new Error("no execution context");
					},
				},
			),
		).toThrow("no execution context");
		await tick();

		expect(events).toEqual(["released"]);
	});

	it("does not log the abort of a wait that uses the signal", async () => {
		events.length = 0;
		const logged = vi.spyOn(console, "error").mockImplementation(() => {});
		const stream = scopedStream(async function* (scope, signal) {
			scope.get("connection");
			yield await wait(60_000, 1, { signal });
		});
		await tick();

		await stream.cancel();

		expect(logged).not.toHaveBeenCalled();
		expect(events).toEqual(["released"]);
		logged.mockRestore();
	});

	it.each([
		"produce",
		"waitUntil",
	])("disposes the scope when the signal aborts during %s", async (step) => {
		events.length = 0;
		const request = new AbortController();
		scopedStream(
			(scope) => {
				scope.get("connection");
				if (step === "produce") request.abort();
				return (async function* () {
					yield 1;
				})();
			},
			{
				signal: request.signal,
				waitUntil: () => {
					if (step === "waitUntil") request.abort();
				},
			},
		);
		await tick();

		expect(events).toEqual(["released"]);
	});
});
