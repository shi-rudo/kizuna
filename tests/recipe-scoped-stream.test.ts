import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const events: string[] = [];

type ScopedStream = (
	produce: (scope: {
		get(key: "connection"): unknown;
	}) => AsyncIterable<number>,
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
		const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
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
});
