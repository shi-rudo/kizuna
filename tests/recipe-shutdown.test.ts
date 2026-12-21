import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const tick = () => new Promise((resolve) => setTimeout(resolve, 30));

type WaitForClose = (
	server: Server,
	closed: Promise<unknown>,
	signal: AbortSignal,
) => Promise<void>;

function typescriptBlocks(path: string): string[] {
	return [
		...readFileSync(join(repositoryRoot, path), "utf8").matchAll(
			/```typescript\s*\n([\s\S]*?)```/g,
		),
	].map((match) => match[1] ?? "");
}

const skill = "skills/kizuna/references/scoping-and-middleware.md";

async function listen(server: Server): Promise<number> {
	await new Promise<void>((resolve) => server.listen(0, resolve));
	return (server.address() as AddressInfo).port;
}

function close(server: Server): Promise<void> {
	return new Promise((resolve) => server.close(() => resolve()));
}

/** Runs the `waitForClose` helper exactly as the skill publishes it. */
describe("the shutdown recipes", () => {
	let directory: string;
	let waitForClose: WaitForClose;

	beforeAll(async () => {
		const helpers = typescriptBlocks(skill).find((block) =>
			block.startsWith("// lib/in-flight.ts"),
		);
		directory = mkdtempSync(join(repositoryRoot, ".kizuna-doc-example-"));
		writeFileSync(join(directory, "in-flight.ts"), helpers ?? "");
		waitForClose = (await import(join(directory, "in-flight.ts"))).waitForClose;
	});

	afterAll(() => {
		rmSync(directory, { force: true, recursive: true });
	});

	it("waits for a request that still uploads its body", async () => {
		const events: string[] = [];
		const server = createServer((incoming, response) => {
			incoming.resume();
			incoming.on("end", () => {
				events.push("handled");
				response.end("ok");
			});
		});
		const upload = request({ port: await listen(server), method: "POST" });
		const responded = new Promise<void>((resolve) =>
			upload.on("response", (response) => response.resume().on("end", resolve)),
		);
		upload.write("first half");
		await tick();

		const closed = waitForClose(
			server,
			close(server),
			AbortSignal.timeout(2000),
		).then(() => events.push("closed"));
		await tick();
		upload.end("second half");
		await Promise.all([responded, closed]);

		expect(events).toEqual(["handled", "closed"]);
	});

	it("closes a connection that becomes idle after close()", async () => {
		const server = createServer((_incoming, response) => {
			setTimeout(() => response.end("ok"), 60);
		});
		server.keepAliveTimeout = 60_000;
		const body = fetch(`http://127.0.0.1:${await listen(server)}`).then(
			(result) => result.text(),
		);
		await tick();

		await waitForClose(server, close(server), AbortSignal.timeout(2000));

		await expect(body).resolves.toBe("ok");
	});

	it("sends a large response to a slow client in full", async () => {
		const size = 32 * 1024 * 1024;
		const server = createServer((_incoming, outgoing) => {
			setTimeout(() => outgoing.end(Buffer.alloc(size)), 60);
		});
		let received = 0;
		const download = request({ port: await listen(server) });
		const finished = new Promise<void>((resolve) => {
			download.on("error", () => resolve());
			download.on("response", (response) => {
				response.pause();
				setTimeout(() => response.resume(), 400);
				response.on("data", (chunk: Buffer) => {
					received += chunk.length;
				});
				response.on("close", resolve);
			});
		});
		download.end();
		await tick();

		await waitForClose(server, close(server), AbortSignal.timeout(4000));
		await finished;

		expect(received).toBe(size);
	});

	it("rejects when the deadline passes with an open connection", async () => {
		const server = createServer(() => {});
		const pending = request({ port: await listen(server) });
		pending.on("error", () => {});
		pending.end();
		await tick();
		const controller = new AbortController();
		const deadline = new Error("shutdown timeout");

		const closed = waitForClose(server, close(server), controller.signal);
		controller.abort(deadline);

		await expect(closed).rejects.toBe(deadline);
		server.closeAllConnections();
	});

	it("waits for the connections before the root is disposed", () => {
		const recipes = [
			...typescriptBlocks("README.md"),
			...typescriptBlocks(skill),
		].filter((block) => /server\.close\(|fastify\.close\(/.test(block));

		expect(recipes).toHaveLength(3);
		for (const recipe of recipes) {
			const waited = recipe.indexOf("await waitForClose(");
			expect(waited).toBeGreaterThan(-1);
			expect(recipe.indexOf("await drain(", waited)).toBeGreaterThan(waited);
		}
	});

	it("starts the NestJS deadline at the signal", () => {
		const bootstrap = typescriptBlocks(skill).find((block) =>
			block.includes("app.enableShutdownHooks("),
		);

		expect(bootstrap).toMatch(/process\.once\('SIGTERM'[\s\S]*setTimeout\(/);
	});
});
