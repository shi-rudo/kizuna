import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
		// biome-ignore lint/correctness/useYield: the producer never gets to an item.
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
});
