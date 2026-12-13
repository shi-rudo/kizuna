import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ContainerBuilder, DisposalError } from "../../src";

// Runs only on Bun with a real PostgreSQL, for example in the step
// `pnpm test:postgres` of the CI job `test-bun`. Without
// KIZUNA_TEST_POSTGRES_URL the suite is skipped. The fixed table name means
// that two runs must not share one database at the same time.
const url = process.env.KIZUNA_TEST_POSTGRES_URL;
const runtime = globalThis as { Bun?: { SQL: SqlConstructor } };
const enabled = url !== undefined && runtime.Bun !== undefined;

type Sql = {
	<T = Record<string, unknown>>(
		strings: TemplateStringsArray,
		...values: unknown[]
	): Promise<T[]>;
	reserve(): Promise<Sql & { release(): void; [Symbol.dispose](): void }>;
	close(): Promise<void>;
};
type SqlConstructor = new (options: { url: string; max: number }) => Sql;

const connect = (max: number): Sql =>
	new (runtime.Bun as { SQL: SqlConstructor }).SQL({ url: url as string, max });

/** A pool singleton whose cleanup closes the pool. */
const poolService = (max: number) => {
	const sql = connect(max);
	return {
		sql,
		closed: false,
		async [Symbol.asyncDispose](): Promise<void> {
			await sql.close();
			this.closed = true;
		},
	};
};

describe.runIf(url !== undefined)("the PostgreSQL integration setup", () => {
	it("runs on Bun when a database is configured", () => {
		// Without Bun the suite below would be skipped and pass without a check.
		expect(runtime.Bun).toBeDefined();
	});
});

describe.skipIf(!enabled)("Kizuna with a real PostgreSQL on Bun", () => {
	let admin: Sql;

	/** Client connections of the test database, without the admin connection. */
	const openConnections = async (): Promise<number> => {
		const [row] = await admin<{ n: number }>`
			select count(*)::int as n from pg_stat_activity
			where datname = current_database()
				and pid <> pg_backend_pid()
				and backend_type = 'client backend'`;
		return row.n;
	};

	/** Waits until the server has dropped closed connections. */
	const settledConnections = async (): Promise<number> => {
		for (let attempt = 0; attempt < 50; attempt++) {
			const open = await openConnections();
			if (open === 0) {
				return 0;
			}
			await new Promise((resolve) => setTimeout(resolve, 20));
		}
		return openConnections();
	};

	beforeAll(async () => {
		admin = connect(1);
		await admin`create table if not exists kizuna_outbox (id serial primary key, message text not null)`;
	});

	afterAll(async () => {
		await admin`drop table if exists kizuna_outbox`;
		await admin.close();
	});

	it("releases the connection of each request scope and closes the pool with no connection open", async () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => poolService(3))
			.registerScopedFactory("connection", ["pool"], (sharedPool) =>
				sharedPool.sql.reserve(),
			)
			.build();

		await Promise.all(
			Array.from({ length: 30 }, async (_, request) => {
				const scope = container.startScope();
				const connection = await scope.get("connection");
				const [row] = await connection<{
					request: number;
				}>`select ${request}::int as request`;
				expect(row.request).toBe(request);
				await scope.disposeAsync();
			}),
		);
		const pool = container.get("pool");
		await container.disposeAsync();

		expect(pool.closed).toBe(true);
		expect(await settledConnections()).toBe(0);
	});

	it("flushes an outbox through an undeclared lookup before the pool closes", async () => {
		await admin`delete from kizuna_outbox`;
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => poolService(2))
			.registerSingletonFactory("outbox", (current) => {
				const pool = current.get("pool");
				return {
					async [Symbol.asyncDispose](): Promise<void> {
						await pool.sql`insert into kizuna_outbox (message) values ('flushed')`;
					},
				};
			})
			.build();
		container.get("outbox");

		await container.disposeAsync();

		const rows = await admin<{
			message: string;
		}>`select message from kizuna_outbox`;
		expect(rows.map((row) => row.message)).toEqual(["flushed"]);
		expect(await settledConnections()).toBe(0);
	});

	it("keeps the pool open when the signal aborts while a consumer still queries", async () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => poolService(2))
			.registerSingletonFactory("report", ["pool"], (sharedPool) => ({
				async [Symbol.asyncDispose](): Promise<void> {
					await sharedPool.sql`select pg_sleep(1)`;
				},
			}))
			.build();
		const pool = container.get("pool");
		container.get("report");

		const error = await container
			.disposeAsync({ signal: AbortSignal.timeout(100) })
			.then(
				() => undefined,
				(rejection: unknown) => rejection,
			);
		const [row] = await pool.sql<{ alive: number }>`select 1 as alive`;

		expect(error).toBeInstanceOf(DisposalError);
		expect((error as DisposalError).failures.map((f) => f.serviceKey)).toEqual([
			"pool",
			"report",
		]);
		expect(row.alive).toBe(1);
		expect(pool.closed).toBe(false);
		await pool.sql.close();
		expect(await settledConnections()).toBe(0);
	});
});
