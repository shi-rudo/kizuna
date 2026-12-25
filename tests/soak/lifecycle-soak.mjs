// A long-running lifecycle and resource test of the built package. It runs
// on Node.js (with --expose-gc) and on Bun.
//
// Each round serves request scopes on two roots: a long-lived root that stays
// open for the whole run, as in a typical process, and a fresh root that
// closes at the end of the round while a few scopes are still open. The
// requests use async factories, async and sync cleanup hooks, groups,
// transients, factories that fail and that the caller retries, nested scopes,
// sync dispose(), cleanup hooks that throw, and abort signals that fire while
// a slow cleanup runs. Each scope receives a request object as a scope value,
// which the caller cleans up. A diagnostics listener receives every event and
// sometimes throws.
//
// At the end the run fails when:
// - a resource is cleaned up twice, or after a dependency of the same
//   container;
// - a scope returns the request of another scope, or cleans up its request;
// - an owned resource is never cleaned up, other than a service that an abort
//   left open;
// - an unexpected error or an unhandled rejection occurs;
// - a planned path never ran, for example no abort fired;
// - the heap after garbage collection grows from the first quarter of the run
//   to the last quarter by more than 10 % plus 4 MiB.
//
// KIZUNA_SOAK_SECONDS sets the duration (default 60), and
// KIZUNA_SOAK_SAMPLE_SECONDS the interval between heap samples (default 10).

import { ContainerBuilder, interfaceToken } from "../../dist/index.mjs";

function positiveNumber(name, fallback) {
	const raw = process.env[name];
	const value = raw === undefined ? fallback : Number(raw);
	if (!Number.isFinite(value) || value <= 0) {
		throw new Error(`${name} must be a positive number, received '${raw}'`);
	}
	return value;
}

const durationMs = positiveNumber("KIZUNA_SOAK_SECONDS", 60) * 1000;
const sampleMs = positiveNumber("KIZUNA_SOAK_SAMPLE_SECONDS", 10) * 1000;
const requestsPerRoot = 2_000;
const concurrency = 50;
const stragglersPerRoot = 5;

const stats = {
	rounds: 0,
	roots: 0,
	requests: 0,
	created: 0,
	cleaned: 0,
	doubleCleanups: 0,
	orderViolations: 0,
	retriedFailures: 0,
	syncDisposals: 0,
	nestedScopes: 0,
	workScopes: 0,
	mixedValues: 0,
	stragglers: 0,
	abortedDisposals: 0,
	abortFailures: 0,
	abortedCreated: 0,
	abortedCleaned: 0,
	hookFailuresThrown: 0,
	hookFailuresReported: 0,
	listenerEvents: 0,
	listenerErrors: 0,
	unexpectedErrors: [],
};

process.on("unhandledRejection", (reason) => {
	stats.unexpectedErrors.push(`unhandled: ${String(reason?.stack ?? reason)}`);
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
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A resource that counts its creation and its cleanup. `kind` names the
 * container that owns it, so the order check compares only resources of the
 * same container.
 */
class Resource {
	cleanups = 0;
	/** True for a scoped resource of a disposal that an abort stops. */
	aborted = false;

	constructor(name, kind, deps = []) {
		this.name = name;
		this.kind = kind;
		this.deps = [];
		/** The stored Promises among the dependencies, for callers to await. */
		this.pending = [];
		for (const dep of deps.flat()) {
			if (typeof dep?.then === "function") {
				// The order check needs the value that the Promise settles to.
				this.pending.push(
					dep.then((value) => {
						this.deps.push(value);
					}),
				);
			} else {
				this.deps.push(dep);
			}
		}
		stats.created++;
	}

	release() {
		this.cleanups++;
		if (this.cleanups > 1) {
			stats.doubleCleanups++;
			return;
		}
		stats.cleaned++;
		if (this.aborted) {
			stats.abortedCleaned++;
		}
		for (const dep of this.deps) {
			if (
				dep instanceof Resource &&
				dep.kind === this.kind &&
				dep.cleanups > 0
			) {
				stats.orderViolations++;
			}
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

/** A resource whose async cleanup takes a while, so an abort can catch it. */
class SlowResource extends Resource {
	async [Symbol.asyncDispose]() {
		await sleep(15);
		this.release();
	}
}

/** A resource with a sync cleanup hook. */
class SyncResource extends Resource {
	dispose() {
		this.release();
	}
}

class HookFailure extends Error {}

/** A resource whose sync cleanup hook throws now and then, after it released. */
let hookCalls = 0;
class FlakyHookResource extends Resource {
	dispose() {
		this.release();
		hookCalls++;
		if (hookCalls % 97 === 0) {
			stats.hookFailuresThrown++;
			throw new HookFailure("cleanup hook failed");
		}
	}
}

/** A transient value that the caller owns; the container never cleans it. */
class Transient {
	constructor(clock) {
		this.clock = clock;
	}
}

const diagnostics = {
	level: "debug",
	listener(event) {
		stats.listenerEvents++;
		// A dependency below a consumer that an abort gave up on is cleaned up
		// later; its failure arrives here instead of in the DisposalError.
		if (
			event.code === "UNAWAITED_CLEANUP_FAILED" &&
			event.error instanceof HookFailure
		) {
			stats.hookFailuresReported++;
		}
		if (stats.listenerEvents % 10_000 === 0) {
			throw new Error("listener failed");
		}
	},
	onListenerError() {
		stats.listenerErrors++;
	},
};

function buildRoot() {
	let flaky = 0;
	stats.roots++;
	return (
		new ContainerBuilder()
			.declareScopeValue(interfaceToken()("request"))
			// The same object under another key still belongs to the caller.
			.registerScopedFactory("session", ["request"], (request) => request)
			.registerSingletonFactory(
				"config",
				() => new SyncResource("config", "root"),
			)
			.registerSingletonFactory(
				"clock",
				() => new SyncResource("clock", "root"),
			)
			.registerSingletonFactory("logger", ["config", "clock"], (c, k) => {
				return new SyncResource("logger", "root", [c, k]);
			})
			.registerSingletonFactory("pool", ["config", "logger"], async (c, l) => {
				await nextTask();
				return new AsyncResource("pool", "root", [c, l]);
			})
			.registerSingletonFactory(
				"cache",
				["config"],
				(c) => new AsyncResource("cache", "root", [c]),
			)
			.addSingletonFactory(
				"handlers",
				["logger"],
				(l) => new SyncResource("handler-a", "root", [l]),
			)
			.addSingletonFactory(
				"handlers",
				["cache"],
				(c) => new SyncResource("handler-b", "root", [c]),
			)
			.addSingletonFactory(
				"handlers",
				["pool"],
				async (p) => new SyncResource("handler-c", "root", [await p]),
			)
			.registerSingletonFactory(
				"repository",
				["pool", "cache"],
				async (p, c) => {
					return new AsyncResource("repository", "root", [await p, c]);
				},
			)
			.registerTransientFactory("id", ["clock"], (k) => new Transient(k))
			.registerScopedFactory(
				"context",
				["clock", "id", "request"],
				(k, i, r) => new SyncResource("context", "scope", [k, i, r]),
			)
			.registerScopedFactory(
				"audit",
				["context"],
				(c) => new FlakyHookResource("audit", "scope", [c]),
			)
			.registerScopedFactory(
				"unitOfWork",
				["pool", "context"],
				async (p, c) => {
					await nextTask();
					return new AsyncResource("unitOfWork", "scope", [await p, c]);
				},
			)
			.registerScopedFactory(
				"exporter",
				["context", "audit"],
				(c, a) => new SlowResource("exporter", "scope", [c, a]),
			)
			.addScopedFactory(
				"middleware",
				["context"],
				(c) => new SyncResource("auth", "scope", [c]),
			)
			.addScopedFactory(
				"middleware",
				["logger"],
				(l) => new SyncResource("trace", "scope", [l]),
			)
			// Every 50th creation rejects. The caller retries, and the retry
			// creates a new value.
			.registerScopedFactory("flaky", ["context"], async (c) => {
				await nextTask();
				flaky++;
				if (flaky % 50 === 0) {
					throw new Error("temporary failure");
				}
				return new AsyncResource("flaky", "scope", [c]);
			})
			.registerScopedFactory(
				"handler",
				(scope) =>
					new AsyncResource("handler", "scope", [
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
			.build({ maxAsyncDisposalConcurrency: 8, diagnostics })
	);
}

/** Counts the failures of a disposal. Only planned failures are expected. */
function recordDisposalError(error) {
	if (error?.code !== "DISPOSAL_FAILED") {
		throw error;
	}
	for (const cause of error.errors) {
		if (cause instanceof HookFailure) {
			stats.hookFailuresReported++;
		} else if (cause?.name === "TimeoutError") {
			stats.abortFailures++;
		} else {
			throw error;
		}
	}
}

/** A resource of the caller that a scope receives as its request. */
const newRequest = () => new SyncResource("request", "caller");

/** Each scope must return its own request, also while others run. */
function checkRequest(scope, request) {
	if (scope.get("request") !== request || scope.get("session") !== request) {
		stats.mixedValues++;
	}
}

async function useFlaky(scope) {
	try {
		await scope.get("flaky");
	} catch (error) {
		if (error?.message !== "temporary failure") {
			throw error;
		}
		stats.retriedFailures++;
		await scope.get("flaky");
	}
}

/** A request with async values that closes with disposeAsync(). */
async function serveFull(scope, request) {
	const handler = scope.get("handler");
	await Promise.all(handler.pending);
	await useFlaky(scope);
	checkRequest(scope, request);
	scope.get("id");
	scope.get("audit");
	if (stats.requests % 7 === 0) {
		const childRequest = newRequest();
		const child = scope.startScope({ values: { request: childRequest } });
		child.get("context");
		child.getAll("middleware");
		checkRequest(child, childRequest);
		stats.nestedScopes++;
		await child.disposeAsync().catch(recordDisposalError);
		childRequest.release();
	}
}

/** A request with sync values only that closes with dispose(). */
function serveLight(scope) {
	scope.get("context");
	scope.getAll("middleware");
	scope.get("audit");
	try {
		scope.dispose();
	} catch (error) {
		recordDisposalError(error);
	}
	stats.syncDisposals++;
}

/** A request whose disposal aborts while a slow cleanup runs. */
async function serveAborted(scope) {
	const exporter = scope.get("exporter");
	await scope.get("unitOfWork");
	// The abort catches the slow exporter. It and the services below it may
	// stay open; the unit of work is a separate branch and must close.
	for (const resource of new Set([exporter, ...exporter.deps])) {
		if (resource instanceof Resource && resource.kind === "scope") {
			resource.aborted = true;
			stats.abortedCreated++;
		}
	}
	stats.abortedDisposals++;
	await scope
		.disposeAsync({ signal: AbortSignal.timeout(2) })
		.catch(recordDisposalError);
}

async function serve(root) {
	const request = newRequest();
	const options = { values: { request } };
	const kind = stats.requests % 25;
	stats.requests++;
	if (kind === 3) {
		stats.workScopes++;
		await root
			.runInScope((workScope) => serveFull(workScope, request), options)
			.catch(recordDisposalError);
		request.release();
		return;
	}
	const scope = root.startScope(options);
	checkRequest(scope, request);
	if (kind === 0) {
		await serveAborted(scope);
	} else if (kind % 10 === 5) {
		serveLight(scope);
	} else {
		try {
			await serveFull(scope, request);
		} finally {
			await scope.disposeAsync().catch(recordDisposalError);
		}
	}
	// A second cleanup here means that the scope cleaned the request up.
	request.release();
}

async function serveMany(root) {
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
}

/** A fresh root closes while a few scopes are still open; they close later. */
async function runShortLivedRoot() {
	const root = buildRoot();
	await serveMany(root);
	const stragglers = [];
	for (let index = 0; index < stragglersPerRoot; index++) {
		const request = newRequest();
		const scope = root.startScope({ values: { request } });
		await Promise.all(scope.get("handler").pending);
		stragglers.push({ scope, request });
	}
	await root.disposeAsync().catch(recordDisposalError);
	for (const { scope, request } of stragglers) {
		await scope.disposeAsync().catch(recordDisposalError);
		request.release();
		stats.stragglers++;
	}
}

const median = (values) => {
	const sorted = [...values].sort((a, b) => a - b);
	return sorted[Math.floor(sorted.length / 2)];
};

const longLivedRoot = buildRoot();
const samples = [];
const start = Date.now();
let nextSample = start;
while (Date.now() - start < durationMs) {
	await serveMany(longLivedRoot);
	await runShortLivedRoot();
	stats.rounds++;
	if (Date.now() >= nextSample) {
		collectGarbage();
		samples.push(process.memoryUsage().heapUsed);
		nextSample += sampleMs;
	}
	if (stats.unexpectedErrors.length > 0) {
		break;
	}
}
await longLivedRoot.disposeAsync().catch(recordDisposalError);
// Cleanups that an abort stopped waiting for finish later.
await sleep(100);
collectGarbage();
samples.push(process.memoryUsage().heapUsed);

// A short run has too few samples for a trend; it checks only the counts.
const quarter = Math.floor(samples.length / 4);
const checksHeap = quarter >= 1 && samples.length >= 5;
// The first sample still includes the warm-up of the runtime.
const early = checksHeap ? median(samples.slice(1, 1 + quarter)) : 0;
const late = checksHeap ? median(samples.slice(-quarter)) : 0;
const heapLimit = early * 1.1 + 4 * 1024 * 1024;
const leftOpen = stats.abortedCreated - stats.abortedCleaned;
const leaked =
	stats.created - stats.abortedCreated - (stats.cleaned - stats.abortedCleaned);
const failures = [];
if (stats.doubleCleanups > 0) {
	failures.push(`${stats.doubleCleanups} double cleanups`);
}
if (stats.orderViolations > 0) {
	failures.push(`${stats.orderViolations} cleanups after a dependency`);
}
if (stats.mixedValues > 0) {
	failures.push(`${stats.mixedValues} scopes returned another request`);
}
if (leaked !== 0) {
	failures.push(`${leaked} resources were never cleaned up`);
}
// An abort leaves services open until the consumer that it gave up on
// finishes; each is a failure with the reason.
if (leftOpen < 0 || leftOpen > stats.abortFailures) {
	failures.push(
		`${leftOpen} resources of aborted disposals stayed open, but the aborts report only ${stats.abortFailures}`,
	);
}
if (stats.hookFailuresReported !== stats.hookFailuresThrown) {
	failures.push(
		`${stats.hookFailuresThrown} hook failures thrown, ${stats.hookFailuresReported} reported`,
	);
}
if (stats.unexpectedErrors.length > 0) {
	failures.push(
		`unexpected errors: ${stats.unexpectedErrors.slice(0, 3).join(" | ")}`,
	);
}
for (const path of [
	"rounds",
	"requests",
	"created",
	"retriedFailures",
	"syncDisposals",
	"nestedScopes",
	"workScopes",
	"stragglers",
	"abortFailures",
	"hookFailuresThrown",
	"listenerErrors",
]) {
	if (stats[path] === 0) {
		failures.push(`no ${path}: the planned path never ran`);
	}
}
if (checksHeap && late > heapLimit) {
	failures.push(
		`heap grew from ${early} to ${late} bytes (limit ${Math.round(heapLimit)})`,
	);
}

const runtime = globalThis.Bun
	? `bun ${globalThis.Bun.version}`
	: `node ${process.version}`;
const { unexpectedErrors, ...counts } = stats;
console.log(
	JSON.stringify({
		runtime,
		seconds: Math.round((Date.now() - start) / 1000),
		...counts,
		leftOpen,
		leaked,
		heapSamples: samples.length,
		heapEarly: early,
		heapLate: late,
		failures,
	}),
);
process.exitCode = failures.length === 0 ? 0 : 1;
