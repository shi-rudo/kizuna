import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import {
	Agent,
	createServer,
	request,
	type Server,
	type ServerResponse,
} from "node:http";
import { type AddressInfo, connect } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const tick = () => new Promise((resolve) => setTimeout(resolve, 30));
const skill = "skills/kizuna/references/scoping-and-middleware.md";

interface InFlight {
	trackResponse(response: ServerResponse): void;
	closeConnections(): void;
	drain(signal: AbortSignal): Promise<void>;
}

function typescriptBlocks(path: string): string[] {
	return [
		...readFileSync(join(repositoryRoot, path), "utf8").matchAll(
			/```typescript\s*\n([\s\S]*?)```/g,
		),
	].map((match) => match[1] ?? "");
}

async function listen(server: Server): Promise<number> {
	await new Promise<void>((resolve) => server.listen(0, resolve));
	return (server.address() as AddressInfo).port;
}

/** Runs the `lib/in-flight` helpers exactly as the skill publishes them. */
describe("the shutdown recipes", () => {
	let directory: string;
	let inFlight: InFlight;

	beforeAll(() => {
		const helpers = typescriptBlocks(skill).find((block) =>
			block.startsWith("// lib/in-flight.ts"),
		);
		directory = mkdtempSync(join(repositoryRoot, ".kizuna-doc-example-"));
		writeFileSync(join(directory, "in-flight.ts"), helpers ?? "");
	});

	afterAll(() => {
		rmSync(directory, { force: true, recursive: true });
	});

	/** A server that tracks its responses, with a fresh copy of the helpers. */
	async function serve(
		handle: (response: ServerResponse, end: () => void) => void,
	) {
		const copy = join(directory, `in-flight-${Math.random()}.ts`);
		writeFileSync(copy, readFileSync(join(directory, "in-flight.ts"), "utf8"));
		inFlight = (await import(copy)) as InFlight;
		const server = createServer((incoming, response) => {
			inFlight.trackResponse(response);
			incoming.resume();
			incoming.on("end", () => handle(response, () => response.end("ok")));
		});
		server.keepAliveTimeout = 60_000;

		return { server, port: await listen(server) };
	}

	/** The steps of the recipes, then what `process.exit()` does to sockets. */
	async function shutDown(server: Server): Promise<void> {
		inFlight.closeConnections();
		server.close();
		await inFlight.drain(AbortSignal.timeout(3000));
	}

	it("waits for a request that still uploads its body", async () => {
		const events: string[] = [];
		const { server, port } = await serve((_response, end) => {
			events.push("handled");
			end();
		});
		const upload = request({ port, method: "POST" });
		const responded = new Promise<void>((resolve) =>
			upload.on("response", (response) => response.resume().on("end", resolve)),
		);
		upload.write("first half");
		await tick();

		const done = shutDown(server).then(() => events.push("drained"));
		await tick();
		upload.end("second half");
		await Promise.all([responded, done]);

		expect(events).toEqual(["handled", "drained"]);
		server.closeAllConnections();
	});

	it("sends a large response to a slow client in full", async () => {
		const size = 32 * 1024 * 1024;
		const { server, port } = await serve((response) => {
			setTimeout(() => response.end(Buffer.alloc(size)), 60);
		});
		let received = 0;
		const download = request({ port });
		const finished = new Promise<void>((resolve) => {
			download.on("error", () => resolve());
			download.on("response", (response) => {
				response.pause();
				setTimeout(() => response.resume(), 300);
				response.on("data", (chunk: Buffer) => {
					received += chunk.length;
				});
				response.on("close", resolve);
			});
		});
		download.end();
		await tick();

		await shutDown(server);
		server.closeAllConnections();
		await finished;

		expect(received).toBe(size);
	});

	it("ends a keep-alive connection that a client keeps busy", async () => {
		const received = Promise.withResolvers<void>();
		const gate = Promise.withResolvers<void>();
		const { server, port } = await serve((_response, end) => {
			received.resolve();
			void gate.promise.then(end);
		});
		const agent = new Agent({ keepAlive: true, maxSockets: 1 });
		const connections: (string | undefined)[] = [];
		let stopped = false;
		const poll = () =>
			new Promise<void>((resolve) => {
				const next = request({ port, agent }, (response) => {
					connections.push(response.headers.connection);
					response.resume().on("end", resolve);
				});
				next.on("error", () => {
					stopped = true;
					resolve();
				});
				next.end();
			});
		// The next request follows each response at once.
		const client = (async () => {
			while (!stopped && connections.length < 20) {
				await poll();
			}
		})();
		await received.promise;

		const done = shutDown(server);
		gate.resolve();
		await Promise.all([done, client]);

		// The running request keeps the connection, the next one closes it.
		expect(connections).toEqual(["keep-alive", "close"]);
		agent.destroy();
	});

	it("does not wait for a connection without a request", async () => {
		const { server, port } = await serve((_response, end) => end());
		const socket = connect(port);
		socket.on("error", () => {});
		await tick();

		await expect(shutDown(server)).resolves.toBeUndefined();

		socket.destroy();
		server.closeAllConnections();
	});

	it("rejects when the deadline passes with a running request", async () => {
		const { server, port } = await serve(() => {});
		const pending = request({ port });
		pending.on("error", () => {});
		pending.end();
		await tick();
		const controller = new AbortController();
		const deadline = new Error("shutdown timeout");

		inFlight.closeConnections();
		server.close();
		const drained = inFlight.drain(controller.signal);
		controller.abort(deadline);

		await expect(drained).rejects.toBe(deadline);
		server.closeAllConnections();
	});

	it("tracks responses and drains before the root is disposed", () => {
		const recipes = [
			...typescriptBlocks("README.md"),
			...typescriptBlocks(skill),
		].filter((block) => /server\.close\(|fastify\.close\(/.test(block));

		expect(recipes).toHaveLength(3);
		for (const recipe of recipes) {
			expect(recipe).toContain("trackResponse(");
			const closing = recipe.indexOf("closeConnections();");
			expect(closing).toBeGreaterThan(-1);
			expect(recipe.indexOf("await drain(", closing)).toBeGreaterThan(closing);
		}
	});

	it("starts the NestJS deadline at the signal", () => {
		const bootstrap = typescriptBlocks(skill).find((block) =>
			block.includes("app.enableShutdownHooks("),
		);

		expect(bootstrap).toMatch(/process\.once\('SIGTERM'[\s\S]*setTimeout\(/);
	});
});
