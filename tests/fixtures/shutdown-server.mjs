// An HTTP server with a PostgreSQL pool, for tests/integration/graceful-shutdown.test.ts.
// It uses the built package and the shutdown steps of the scopes guide
// (docs/src/content/docs/guides/scopes.md). It writes one JSON event per line
// to stdout, so that the test can see what happened inside the process.
import { writeSync } from "node:fs";
import { createServer } from "node:http";
import { ContainerBuilder } from "@shirudo/kizuna";
import pg from "pg";

const deadline = Number(process.env.SHUTDOWN_DEADLINE_MS);
// writeSync(): process.exit() must not lose the last events.
const report = (event, details = {}) =>
	writeSync(1, `${JSON.stringify({ event, ...details })}\n`);

const scopes = { started: 0, disposed: 0 };

const container = new ContainerBuilder()
	.registerSingletonFactory("pool", () => {
		const pool = new pg.Pool({
			connectionString: process.env.DATABASE_URL,
			application_name: process.env.APPLICATION_NAME,
			max: 4,
		});
		return {
			connect: () => pool.connect(),
			query: (text, values) => pool.query(text, values),
			async [Symbol.asyncDispose]() {
				const borrowed = pool.totalCount - pool.idleCount;
				await pool.end();
				report("cleaned", { service: "pool", borrowed });
			},
		};
	})
	// Writes to the database during its cleanup, so it needs an open pool then.
	.registerSingletonFactory("journal", ["pool"], (pool) => {
		let commits = 0;
		return {
			add: () => {
				commits++;
			},
			async [Symbol.asyncDispose]() {
				await pool.query("insert into journal (commits) values ($1)", [
					commits,
				]);
				report("cleaned", { service: "journal" });
			},
		};
	})
	// An asynchronous singleton that the first request creates.
	.registerSingletonFactory("prices", ["pool"], async (pool) => {
		report("creating", { service: "prices" });
		const result = await pool.query("select 42 as price, pg_sleep(0.4)");
		return {
			price: result.rows[0].price,
			async [Symbol.asyncDispose]() {
				await pool.query("select 1");
				report("cleaned", { service: "prices" });
			},
		};
	})
	.registerScopedFactory("connection", ["pool"], async (pool) => {
		const client = await pool.connect();
		return {
			query: (text, values) => client.query(text, values),
			[Symbol.dispose]: () => client.release(),
		};
	})
	.registerScopedFactory(
		"orders",
		["connection", "journal"],
		(connecting, journal) => ({
			// Two inserts in one transaction, with time between them.
			async place(id, milliseconds) {
				const connection = await connecting;
				await connection.query("begin");
				try {
					await connection.query("insert into orders (id) values ($1)", [id]);
					await connection.query("select pg_sleep($1)", [milliseconds / 1000]);
					await connection.query(
						"insert into order_lines (order_id) values ($1)",
						[id],
					);
					await connection.query("commit");
				} catch (error) {
					await connection.query("rollback");
					throw error;
				}
				journal.add();
			},
			// Keeps a transaction open and never ends.
			async hang(id) {
				const connection = await connecting;
				await connection.query("begin");
				await connection.query("insert into orders (id) values ($1)", [id]);
				report("hanging", { id });
				await new Promise(() => {});
			},
		}),
	)
	.build();

const routes = {
	"/orders": async (scope, id, milliseconds) => {
		await scope.get("orders").place(id, milliseconds);
		return { id };
	},
	"/prices": async (scope) => ({ price: (await scope.get("prices")).price }),
	"/hang": (scope, id) => scope.get("orders").hang(id),
};

// The work of the running requests, by request id. The shutdown waits for it.
const inFlight = new Map();

const send = (response, status, body) => {
	response.writeHead(status, { "content-type": "application/json" });
	response.end(JSON.stringify(body));
};

const server = createServer((request, response) => {
	const url = new URL(request.url, "http://localhost");
	const id = url.searchParams.get("id");
	const milliseconds = Number(url.searchParams.get("ms"));
	const work = (async () => {
		let scope;
		try {
			// During the shutdown, startScope() throws a ContainerDisposedError.
			scope = container.startScope();
			scopes.started++;
			send(response, 200, await routes[url.pathname](scope, id, milliseconds));
		} catch (error) {
			send(response, error.name === "ContainerDisposedError" ? 503 : 500, {
				error: String(error),
			});
		} finally {
			if (scope) {
				await scope.disposeAsync();
				scopes.disposed++;
			}
		}
	})();
	inFlight.set(id, work);
	report("started", { id });
	const forget = () => {
		inFlight.delete(id);
		report("finished", { id });
	};
	work.then(forget, (error) => {
		report("scope-cleanup-failed", { id, error: String(error) });
		forget();
	});
});

// Waits until all running requests have finished and disposed their scopes.
// Rejects when the signal aborts.
function drain(signal) {
	return new Promise((resolve, reject) => {
		const onAbort = () => reject(signal.reason);
		signal.addEventListener("abort", onAbort, { once: true });
		void (async () => {
			while (inFlight.size > 0) {
				await Promise.allSettled(inFlight.values());
			}
			signal.removeEventListener("abort", onAbort);
			resolve();
		})();
	});
}

process.once("SIGTERM", async () => {
	report("signal", { inFlight: [...inFlight.keys()] });
	const controller = new AbortController();
	const timer = setTimeout(
		() => controller.abort(new Error("shutdown timeout")),
		deadline,
	);
	let exitCode = 0;
	try {
		// Without this, clients can send new requests on open connections, and the
		// drain never ends.
		server.prependListener("request", (_request, response) => {
			response.setHeader("Connection", "close");
		});
		server.close();
		await drain(controller.signal);
		report("drained", scopes);
		await container.disposeAsync({ signal: controller.signal });
	} catch (error) {
		report("shutdown-failed", { error: String(error) });
		exitCode = 1;
	} finally {
		clearTimeout(timer);
	}
	report("exit", { exitCode });
	process.exit(exitCode);
});

// Port 0: the system chooses a free port.
server.listen(0, "127.0.0.1", () =>
	report("listening", { port: server.address().port }),
);
