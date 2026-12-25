import { type ChildProcess, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import pg from "pg";
import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
} from "vitest";

// Starts tests/fixtures/shutdown-server.mjs as its own process, on the runtime
// that runs this test, and stops it with SIGTERM. It needs `pnpm build` and a
// real PostgreSQL. Without KIZUNA_TEST_POSTGRES_URL the suite is skipped. Two
// runs must not share one database at the same time.
const url = process.env.KIZUNA_TEST_POSTGRES_URL;
const fixture = fileURLToPath(
	new URL("../fixtures/shutdown-server.mjs", import.meta.url),
);
const applicationName = "kizuna-shutdown-server";

type ServerEvent = { event: string; [detail: string]: unknown };

/** The server process and the events that it has written so far. */
class Server {
	readonly events: ServerEvent[] = [];
	readonly exited: Promise<number | null>;
	errors = "";
	private readonly process: ChildProcess;
	private readonly listeners = new Set<() => void>();
	private origin = "";

	constructor(deadline: number) {
		this.process = spawn(process.execPath, [fixture], {
			env: {
				...process.env,
				APPLICATION_NAME: applicationName,
				DATABASE_URL: url,
				SHUTDOWN_DEADLINE_MS: String(deadline),
			},
			stdio: ["ignore", "pipe", "pipe"],
		});
		let rest = "";
		this.process.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
			const lines = (rest + chunk).split("\n");
			rest = lines.pop() ?? "";
			this.events.push(...lines.map((line) => JSON.parse(line)));
			this.notify();
		});
		this.process.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
			this.errors += chunk;
		});
		// "close" comes after the last output, "exit" can come before it.
		this.exited = new Promise((resolve) => {
			this.process.once("close", (code) => {
				resolve(code);
				this.notify();
			});
		});
	}

	named(event: string): ServerEvent[] {
		return this.events.filter((entry) => entry.event === event);
	}

	/** Waits for the given number of events with this name. */
	async waitFor(event: string, count = 1): Promise<ServerEvent> {
		while (this.named(event).length < count) {
			if (this.process.exitCode !== null || this.process.signalCode !== null) {
				throw new Error(`The server ended before "${event}": ${this.errors}`);
			}
			await new Promise<void>((resolve) => {
				const listener = () => {
					this.listeners.delete(listener);
					resolve();
				};
				this.listeners.add(listener);
			});
		}
		return this.named(event)[count - 1];
	}

	async listen(): Promise<void> {
		const { port } = await this.waitFor("listening");
		this.origin = `http://127.0.0.1:${port}`;
	}

	/** The status and body, or status 0 when no response arrived. */
	async request(
		path: string,
		signal?: AbortSignal,
	): Promise<{ status: number; body?: unknown }> {
		try {
			const response = await fetch(this.origin + path, {
				method: "POST",
				signal,
			});
			return { status: response.status, body: await response.json() };
		} catch {
			return { status: 0 };
		}
	}

	terminate(): void {
		this.process.kill("SIGTERM");
	}

	async kill(): Promise<void> {
		this.process.kill("SIGKILL");
		await this.exited;
	}

	private notify(): void {
		for (const listener of [...this.listeners]) {
			listener();
		}
	}
}

describe.skipIf(url === undefined)(
	"a server with a real PostgreSQL that receives SIGTERM",
	() => {
		let admin: pg.Client;
		let server: Server;

		const column = async (query: string): Promise<unknown[]> =>
			(await admin.query({ text: query, rowMode: "array" })).rows.map(
				(row) => row[0],
			);

		/** The connections of the server that the database still knows. */
		const openConnections = async (): Promise<unknown> => {
			const count = `select count(*)::int from pg_stat_activity where application_name = '${applicationName}'`;
			let [open] = await column(count);
			for (let attempt = 0; open !== 0 && attempt < 100; attempt++) {
				await new Promise((resolve) => setTimeout(resolve, 20));
				[open] = await column(count);
			}
			return open;
		};

		const start = async (deadline: number): Promise<void> => {
			server = new Server(deadline);
			await server.listen();
		};

		beforeAll(async () => {
			admin = new pg.Client({ connectionString: url });
			await admin.connect();
			await admin.query(`
				drop table if exists order_lines, orders, journal;
				create table orders (id text primary key);
				create table order_lines (order_id text not null references orders);
				create table journal (commits int not null)`);
		});

		beforeEach(async () => {
			await admin.query("truncate order_lines, orders, journal");
		});

		afterEach(async () => {
			await server.kill();
		});

		afterAll(async () => {
			await admin.query("drop table if exists order_lines, orders, journal");
			await admin.end();
		});

		it("completes the running requests under load, and then closes every connection", async () => {
			await start(10_000);
			// More clients than connections in the pool, so at each moment some
			// requests hold a transaction and others wait for a connection.
			const responses = new Map<string, number>();
			let stopping = false;
			const clients = Array.from({ length: 12 }, async (_, client) => {
				for (let round = 0; ; round++) {
					const id = `${client}-${round}`;
					const { status } = await server.request(`/orders?id=${id}&ms=50`);
					responses.set(id, status);
					if (status !== 200) {
						// Before the signal, each request must succeed.
						expect(stopping).toBe(true);
						return;
					}
				}
			});
			await server.waitFor("finished", 40);

			stopping = true;
			server.terminate();
			const code = await server.exited;
			await Promise.all(clients);

			expect(server.errors).toBe("");
			expect(code).toBe(0);
			// The requests that ran when the signal arrived got their response.
			const running = server.named("signal")[0].inFlight as string[];
			expect(running.length).toBeGreaterThan(4);
			expect(running.map((id) => [id, responses.get(id)])).toEqual(
				running.map((id) => [id, 200]),
			);
			// Each response stands for a complete transaction, and no transaction
			// is there without its response.
			const confirmed = [...responses.keys()]
				.filter((id) => responses.get(id) === 200)
				.sort();
			expect((await column("select id from orders")).sort()).toEqual(confirmed);
			expect((await column("select order_id from order_lines")).sort()).toEqual(
				confirmed,
			);
			// The journal wrote its entry through the pool during the cleanup.
			expect(await column("select commits from journal")).toEqual([
				confirmed.length,
			]);
			const [drained] = server.named("drained");
			expect(drained.disposed).toBe(drained.started);
			expect(server.named("cleaned")).toEqual([
				{ event: "cleaned", service: "journal" },
				{ event: "cleaned", service: "pool", borrowed: 0 },
			]);
			expect(await openConnections()).toBe(0);
		});

		it("waits for the transaction of a client that has left", async () => {
			await start(10_000);
			const client = new AbortController();
			const response = server.request("/orders?id=left&ms=600", client.signal);
			await server.waitFor("started");
			client.abort();
			expect(await response).toEqual({ status: 0 });

			server.terminate();

			expect(await server.exited).toBe(0);
			expect(server.named("signal")[0].inFlight).toEqual(["left"]);
			expect(await column("select order_id from order_lines")).toEqual([
				"left",
			]);
			expect(await column("select commits from journal")).toEqual([1]);
			expect(await openConnections()).toBe(0);
		});

		it("cleans a singleton that is still in creation when the signal arrives", async () => {
			await start(10_000);
			const response = server.request("/prices?id=first");
			await server.waitFor("creating");

			server.terminate();

			expect(await response).toEqual({ status: 200, body: { price: 42 } });
			expect(await server.exited).toBe(0);
			expect(server.named("cleaned").map((entry) => entry.service)).toEqual([
				"prices",
				"pool",
			]);
			expect(await openConnections()).toBe(0);
		});

		it("ends at the deadline when a request never ends, and keeps no transaction", async () => {
			await start(500);
			const response = server.request("/hang?id=stuck");
			await server.waitFor("hanging");
			const signaled = performance.now();

			server.terminate();
			const code = await server.exited;
			const elapsed = performance.now() - signaled;

			expect(code).toBe(1);
			expect(server.named("shutdown-failed")).toEqual([
				{ event: "shutdown-failed", error: "Error: shutdown timeout" },
			]);
			expect(elapsed).toBeGreaterThan(450);
			expect(elapsed).toBeLessThan(5_000);
			expect(await response).toEqual({ status: 0 });
			// The running request could still use the pool until the process ended.
			expect(server.named("cleaned")).toEqual([]);
			expect(await openConnections()).toBe(0);
			expect(await column("select id from orders")).toEqual([]);
		});
	},
);
