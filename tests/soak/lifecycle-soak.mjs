// A long-running lifecycle and resource test of the built package. It runs
// on Node.js (with --expose-gc) and on Bun.
//
// The workload rebuilds a root container again and again. Each root serves
// many concurrent request scopes with async factories, async cleanup hooks,
// groups, transients, failing factories that a caller retries, and disposal
// signals. Each root then closes after its scopes.
//
// At the end the run fails when:
// - a resource is cleaned up twice, or an owned resource is never cleaned up;
// - an unexpected error or an unhandled rejection occurs;
// - the heap after garbage collection grows from the first quarter of the run
//   to the last quarter by more than 10 % plus 4 MiB.
//
// KIZUNA_SOAK_SECONDS sets the duration (default 60), and
// KIZUNA_SOAK_SAMPLE_SECONDS the interval between heap samples (default 10).

import { ContainerBuilder } from "../../dist/index.mjs";

const durationMs = Number(process.env.KIZUNA_SOAK_SECONDS ?? 60) * 1000;
const sampleMs = Number(process.env.KIZUNA_SOAK_SAMPLE_SECONDS ?? 10) * 1000;
const requestsPerRoot = 2_000;
const concurrency = 50;

const stats = {
	roots: 0,
	requests: 0,
	created: 0,
	cleaned: 0,
	doubleCleanups: 0,
	retriedFailures: 0,
	unexpectedErrors: [],
	unhandledRejections: 0,
};

process.on("unhandledRejection", (reason) => {
	stats.unhandledRejections++;
	stats.unexpectedErrors.push(`unhandled: ${String(reason)}`);
});

const collectGarbage = () => {
	if (typeof globalThis.Bun?.gc === "function") {
		globalThis.Bun.gc(true);
	} else if (typeof globalThis.gc === "function") {
		globalThis.gc();
	} else {
		throw new Error("Run Node.js with --expose-gc");
	}
};

const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A resource that counts its creation and its cleanup. */
class Resource {
	cleanups = 0;

	constructor(name, deps = []) {
		this.name = name;
		this.deps = deps;
		stats.created++;
	}

	release() {
		this.cleanups++;
		if (this.cleanups > 1) {
			stats.doubleCleanups++;
		} else {
			stats.cleaned++;
		}
	}
}

/** A resource with an async cleanup hook. */
class AsyncResource extends Resource {
	async [Symbol.asyncDispose]() {
		await nextTask();
		this.release();
	}
}

/** A resource with a sync cleanup hook. */
class SyncResource extends Resource {
	dispose() {
		this.release();
	}
}

/** A transient value that the caller owns; the container never cleans it. */
class Transient {
	constructor(clock) {
		this.clock = clock;
	}
}

function buildRoot() {
	let flaky = 0;
	return (
		new ContainerBuilder()
			.registerSingletonFactory("config", () => new SyncResource("config"))
			.registerSingletonFactory("clock", () => new SyncResource("clock"))
			.registerSingletonFactory("logger", ["config", "clock"], (c, k) => {
				return new SyncResource("logger", [c, k]);
			})
			.registerSingletonFactory("pool", ["config", "logger"], async (c, l) => {
				await nextTask();
				return new AsyncResource("pool", [c, await l]);
			})
			.registerSingletonFactory(
				"cache",
				["config"],
				(c) => new AsyncResource("cache", [c]),
			)
			.addSingletonFactory(
				"handlers",
				["logger"],
				(l) => new SyncResource("handler-a", [l]),
			)
			.addSingletonFactory(
				"handlers",
				["cache"],
				(c) => new SyncResource("handler-b", [c]),
			)
			.addSingletonFactory(
				"handlers",
				["pool"],
				(p) => new SyncResource("handler-c", [p]),
			)
			.registerSingletonFactory(
				"repository",
				["pool", "cache"],
				async (p, c) => {
					return new AsyncResource("repository", [await p, c]);
				},
			)
			.registerTransientFactory("id", ["clock"], (k) => new Transient(k))
			.registerScopedFactory(
				"context",
				["clock", "id"],
				(k, i) => new SyncResource("context", [k, i]),
			)
			.registerScopedFactory(
				"unitOfWork",
				["pool", "context"],
				async (p, c) => {
					await nextTask();
					return new AsyncResource("unitOfWork", [await p, c]);
				},
			)
			.addScopedFactory(
				"middleware",
				["context"],
				(c) => new SyncResource("auth", [c]),
			)
			.addScopedFactory(
				"middleware",
				["logger"],
				(l) => new SyncResource("trace", [l]),
			)
			// Every 50th creation rejects. The caller retries, and the retry
			// creates a new value.
			.registerScopedFactory("flaky", ["context"], async (c) => {
				await nextTask();
				flaky++;
				if (flaky % 50 === 0) {
					throw new Error("temporary failure");
				}
				return new AsyncResource("flaky", [c]);
			})
			.registerScopedFactory(
				"handler",
				(scope) =>
					new AsyncResource("handler", [
						scope.get("repository"),
						scope.get("unitOfWork"),
						scope.getAll("middleware"),
						scope.getAll("handlers"),
					]),
				"repository",
				"unitOfWork",
				"middleware",
				"handlers",
			)
			.build({ maxAsyncDisposalConcurrency: 8 })
	);
}

async function serve(root) {
	const scope = root.startScope();
	try {
		const handler = scope.get("handler");
		await Promise.all(handler.deps.flat());
		try {
			await scope.get("flaky");
		} catch (error) {
			if (error?.message !== "temporary failure") {
				throw error;
			}
			stats.retriedFailures++;
			await scope.get("flaky");
		}
		scope.get("id");
	} finally {
		// Most scopes close with a signal that does not fire in time.
		const signal =
			stats.requests % 3 === 0 ? AbortSignal.timeout(60_000) : undefined;
		await scope.disposeAsync({ signal });
		stats.requests++;
	}
}

async function runRoot() {
	const root = buildRoot();
	stats.roots++;
	let started = 0;
	const worker = async () => {
		while (started < requestsPerRoot) {
			started++;
			try {
				await serve(root);
			} catch (error) {
				stats.unexpectedErrors.push(String(error?.stack ?? error));
			}
		}
	};
	await Promise.all(Array.from({ length: concurrency }, worker));
	await root.disposeAsync();
}

const median = (values) => {
	const sorted = [...values].sort((a, b) => a - b);
	return sorted[Math.floor(sorted.length / 2)];
};

const samples = [];
const start = Date.now();
let nextSample = start;
while (Date.now() - start < durationMs) {
	await runRoot();
	if (Date.now() >= nextSample) {
		collectGarbage();
		samples.push(process.memoryUsage().heapUsed);
		nextSample += sampleMs;
	}
	if (stats.unexpectedErrors.length > 0) {
		break;
	}
}
await nextTask();
collectGarbage();
samples.push(process.memoryUsage().heapUsed);

// A short run has too few samples for a trend; it checks only the counts.
const quarter = Math.floor(samples.length / 4);
const checksHeap = quarter >= 1 && samples.length >= 5;
// The first sample still includes the warm-up of the runtime.
const early = checksHeap ? median(samples.slice(1, 1 + quarter)) : 0;
const late = checksHeap ? median(samples.slice(-quarter)) : 0;
const heapLimit = early * 1.1 + 4 * 1024 * 1024;
const failures = [];
if (stats.doubleCleanups > 0) {
	failures.push(`${stats.doubleCleanups} double cleanups`);
}
if (stats.created !== stats.cleaned) {
	failures.push(
		`${stats.created - stats.cleaned} resources were never cleaned up`,
	);
}
if (stats.unexpectedErrors.length > 0) {
	failures.push(
		`unexpected errors: ${stats.unexpectedErrors.slice(0, 3).join(" | ")}`,
	);
}
if (checksHeap && late > heapLimit) {
	failures.push(
		`heap grew from ${early} to ${late} bytes (limit ${Math.round(heapLimit)})`,
	);
}

const runtime = globalThis.Bun
	? `bun ${globalThis.Bun.version}`
	: `node ${process.version}`;
console.log(
	JSON.stringify({
		runtime,
		seconds: Math.round((Date.now() - start) / 1000),
		roots: stats.roots,
		requests: stats.requests,
		created: stats.created,
		cleaned: stats.cleaned,
		retriedFailures: stats.retriedFailures,
		heapSamples: samples.length,
		heapEarly: early,
		heapLate: late,
		failures,
	}),
);
process.exitCode = failures.length === 0 ? 0 : 1;
