import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ContainerBuilder } from "../src";
import { propertyRuns } from "./support/property-runs";

/**
 * Deterministic tests of async interleavings. A scheduler from the
 * property-testing tool decides when each async factory settles, when each
 * cleanup hook finishes, when each disposal starts, when a second disposal
 * call and a lookup during disposal happen, and when an abort signal fires.
 * Each case replays from its seed and path.
 *
 * The checks hold for every order that the scheduler picks:
 *
 * - each disposal settles, and no cleanup starts twice;
 * - inside one container, a dependency starts its cleanup only after each
 *   consumer cleanup that received it has finished;
 * - the limit of concurrent cleanups holds for each disposal;
 * - a lookup after a disposal started fails, and a second disposal call while
 *   the first runs gets the same result;
 * - without an abort that gives up on a cleanup, each fulfilled value is
 *   cleaned up once, a rejected value never, and each disposal reports exactly
 *   the factory rejections that arrived after it started;
 * - after an abort, a disposal reports only factory rejections and the abort
 *   reason, and each owned value that it never cleaned up is such a failure.
 *
 * In a case with an abort, one cleanup can hang until every disposal settled,
 * and one cleanup can need a real timer turn, so the one task of grace after
 * the abort can run out.
 */

type Lifetime = "singleton" | "scoped";

interface KeySpec {
	readonly key: string;
	readonly lifetime: Lifetime;
	readonly deps: readonly number[];
	readonly rejects: boolean;
}

/** One stored Promise: its container and when it rejected. */
interface FactoryRecord {
	readonly key: string;
	readonly container: number;
	/** When the Promise of the factory rejected. */
	failedAt?: number;
	rejectedAt?: number;
	/** True once the stored Promise settled either way. */
	settled?: boolean;
	error?: unknown;
}

interface Tracker {
	/** The key whose cleanup settles only after every disposal settled. */
	readonly hangingKey: string | undefined;
	/**
	 * Releases the hanging cleanup after every disposal settled, so a cleanup
	 * that waited for its slot could start then if the disposal let it.
	 */
	readonly release: PromiseWithResolvers<void>;
	/** The key whose cleanup needs a real timer turn, in a case with an abort. */
	readonly slowKey: string | undefined;
	/** The running cleanups of each container; each disposal has its own limit. */
	readonly running: number[];
	maxRunning: number;
	tick: number;
	readonly values: AsyncValue[];
	readonly records: FactoryRecord[];
	/** The tick at which the disposal of each container started. */
	readonly disposalStart: number[];
	/** The tick at which the first disposal call of each container settled. */
	readonly disposalEnd: number[];
}

class AsyncValue {
	readonly starts: number[] = [];
	readonly ends: number[] = [];

	constructor(
		readonly spec: KeySpec,
		readonly container: number,
		readonly deps: readonly AsyncValue[],
		private readonly tracker: Tracker,
		private readonly scheduler: fc.Scheduler,
	) {
		tracker.values.push(this);
	}

	async dispose(): Promise<void> {
		this.starts.push(++this.tracker.tick);
		const running = this.tracker.running;
		running[this.container] = (running[this.container] ?? 0) + 1;
		this.tracker.maxRunning = Math.max(
			this.tracker.maxRunning,
			running[this.container],
		);
		try {
			if (this.spec.key === this.tracker.hangingKey) {
				await this.tracker.release.promise;
			}
			await this.scheduler.schedule(
				Promise.resolve(),
				`cleanup ${this.spec.key}@${this.container}`,
			);
			if (this.spec.key === this.tracker.slowKey) {
				// Timers run in order, so the outcome against the grace timer
				// of an abort stays the same for the same schedule.
				await new Promise((resolve) => setTimeout(resolve, 0));
			}
		} finally {
			this.tracker.running[this.container]--;
			this.ends.push(++this.tracker.tick);
		}
	}
}

const graphArbitrary = fc
	.array(
		fc.record({
			lifetime: fc.constantFrom<Lifetime>("singleton", "scoped"),
			depPicks: fc.array(fc.nat(), { maxLength: 3 }),
			// About one key in eight rejects.
			rejects: fc.integer({ min: 0, max: 7 }).map((roll) => roll === 0),
		}),
		{ minLength: 1, maxLength: 7 },
	)
	.map((raw) => {
		const specs: KeySpec[] = [];
		raw.forEach((entry, index) => {
			const allowed = specs
				.map((spec, position) => ({ spec, position }))
				.filter(
					({ spec }) =>
						entry.lifetime === "scoped" || spec.lifetime === "singleton",
				)
				.map(({ position }) => position);
			specs.push({
				key: `k${index}`,
				lifetime: entry.lifetime,
				deps:
					allowed.length === 0
						? []
						: [
								...new Set(
									entry.depPicks.map((pick) => allowed[pick % allowed.length]),
								),
							],
				rejects: entry.rejects,
			});
		});
		return specs;
	});

class FactoryFailure extends Error {
	constructor(readonly key: string) {
		super(`${key} failed`);
	}
}

interface DynamicContainer {
	get(key: string): Promise<AsyncValue>;
	startScope(): DynamicContainer;
	disposeAsync(options?: { signal?: AbortSignal }): Promise<void>;
}

type DynamicBuilder = Record<
	string,
	(key: string, deps: readonly string[], factory: unknown) => DynamicBuilder
> & { build(options?: object): DynamicContainer };

function buildRoot(
	specs: readonly KeySpec[],
	scheduler: fc.Scheduler,
	tracker: Tracker,
	containerOf: () => number,
	limit: number | undefined,
): DynamicContainer {
	let builder = new ContainerBuilder() as unknown as DynamicBuilder;
	for (const spec of specs) {
		const method =
			spec.lifetime === "singleton"
				? "registerSingletonFactory"
				: "registerScopedFactory";
		builder = builder[method](
			spec.key,
			spec.deps.map((dep) => specs[dep].key),
			(...deps: Promise<AsyncValue>[]) => {
				const container = spec.lifetime === "singleton" ? 0 : containerOf();
				const created = (async () => {
					await scheduler.schedule(Promise.resolve(), `create ${spec.key}`);
					const received = await Promise.all(deps);
					if (spec.rejects) {
						throw new FactoryFailure(spec.key);
					}
					return new AsyncValue(spec, container, received, tracker, scheduler);
				})();
				// The lifecycle sees the rejection some microtasks after this time,
				// and the handler of the caller some time after the lifecycle.
				created.catch(() => {
					const record = tracker.records.find(
						(entry) => entry.key === spec.key && entry.container === container,
					);
					if (record) {
						record.failedAt = ++tracker.tick;
					}
				});
				return created;
			},
		);
	}
	// The scenarios also resolve scoped services through the root.
	return builder.build(
		limit === undefined
			? { rootScopedServices: "allow" }
			: { maxAsyncDisposalConcurrency: limit, rootScopedServices: "allow" },
	);
}

const scenarioArbitrary = fc.record({
	specs: graphArbitrary,
	scopeCount: fc.integer({ min: 0, max: 2 }),
	limit: fc.option(fc.integer({ min: 1, max: 3 }), { nil: undefined }),
	/** The root waits for the scopes, as an application should do. */
	rootAfterScopes: fc.boolean(),
	abort: fc.boolean(),
	/** With an abort, the cleanup of this key settles only after the disposals. */
	hangPick: fc.option(fc.nat(), { nil: undefined }),
	/** With an abort, the cleanup of this key needs a real timer turn. */
	slowPick: fc.option(fc.nat(), { nil: undefined }),
	/** A second disposal call on this container. */
	secondPick: fc.option(fc.nat(), { nil: undefined }),
	/** A lookup on this container and key after its disposal started. */
	lookupPick: fc.option(fc.tuple(fc.nat(), fc.nat()), { nil: undefined }),
});

/**
 * A dependency starts only after each started consumer cleanup finished. A
 * consumer whose cleanup never started, because an abort ended the wait for
 * its slot, runs no cleanup that could still use the dependency.
 */
function checkOrder(values: readonly AsyncValue[]): void {
	for (const consumer of values) {
		if (consumer.starts.length === 0) {
			continue;
		}
		for (const dep of consumer.deps) {
			if (dep.container !== consumer.container || dep.starts.length === 0) {
				continue;
			}
			const consumerEnd = consumer.ends[0];
			expect(
				consumerEnd !== undefined && consumerEnd < dep.starts[0],
				`${consumer.spec.key}@${consumer.container} must finish before ${dep.spec.key} starts`,
			).toBe(true);
		}
	}
}

const errorsOf = (outcome: unknown): unknown[] =>
	outcome === "fulfilled"
		? []
		: ((outcome as { errors?: unknown[] }).errors ?? []);

function errorCode(error: unknown): string | undefined {
	const code = (error as { code?: string } | undefined)?.code;
	const causeCode = (error as { cause?: { code?: string } } | undefined)?.cause
		?.code;
	return code === "SERVICE_RESOLUTION_FAILED" ? causeCode : code;
}

describe("async interleavings of creation and disposal", () => {
	it("keep the cleanup guarantees in every scheduled order", async () => {
		await fc.assert(
			fc.asyncProperty(
				scenarioArbitrary,
				fc.scheduler(),
				async (scenario, s) => {
					const { specs, scopeCount, limit, rootAfterScopes, abort } = scenario;
					const pickKey = (pick: number | undefined) =>
						abort && pick !== undefined
							? specs[pick % specs.length].key
							: undefined;
					const tracker: Tracker = {
						hangingKey: pickKey(scenario.hangPick),
						release: Promise.withResolvers<void>(),
						slowKey: pickKey(scenario.slowPick),
						running: [],
						maxRunning: 0,
						tick: 0,
						values: [],
						records: [],
						disposalStart: [],
						disposalEnd: [],
					};
					let resolving = 0;
					const root = buildRoot(specs, s, tracker, () => resolving, limit);
					const containers = [root];
					for (let index = 0; index < scopeCount; index++) {
						containers.push(root.startScope());
					}
					const resolved: Promise<unknown>[] = [];
					containers.forEach((container, index) => {
						resolving = index;
						for (const spec of specs) {
							if (index === 0 || spec.lifetime === "scoped") {
								// The Promise that get() returns is the stored one. Its
								// rejection time decides whether a disposal reports it.
								const record: FactoryRecord = {
									key: spec.key,
									container: index,
								};
								tracker.records.push(record);
								resolved.push(
									container.get(spec.key).then(
										() => {
											record.settled = true;
										},
										(error: unknown) => {
											record.settled = true;
											record.rejectedAt = ++tracker.tick;
											record.error = error;
										},
									),
								);
							}
						}
					});
					resolving = -1;

					const controller = new AbortController();
					const signal = abort ? controller.signal : undefined;
					if (abort) {
						void s
							.schedule(Promise.resolve(), "abort")
							.then(() => controller.abort(new Error("timeout")));
					}

					// The first disposal call of each container, its start, and its result.
					const started = containers.map(() => Promise.withResolvers<void>());
					const settled = containers.map(() => false);
					const dispose = (index: number): Promise<unknown> => {
						tracker.disposalStart[index] = ++tracker.tick;
						started[index].resolve();
						return containers[index]
							.disposeAsync({ signal })
							.then(
								() => "fulfilled",
								(error: unknown) => error,
							)
							.finally(() => {
								settled[index] = true;
								tracker.disposalEnd[index] = ++tracker.tick;
							});
					};
					const scopeDisposals = containers
						.slice(1)
						.map((_, index) =>
							s
								.schedule(Promise.resolve(), `dispose scope ${index + 1}`)
								.then(() => dispose(index + 1)),
						);
					const rootDisposal = (
						rootAfterScopes
							? Promise.all(scopeDisposals)
							: s.schedule(Promise.resolve(), "dispose root")
					).then(() => dispose(0));
					const firstCalls = [rootDisposal, ...scopeDisposals];

					const extra: Promise<unknown>[] = [];
					if (scenario.secondPick !== undefined) {
						const index = scenario.secondPick % containers.length;
						extra.push(
							started[index].promise
								.then(() => s.schedule(Promise.resolve(), "second disposal"))
								.then(async () => {
									const firstSettled = settled[index];
									// Work of the container that was still open at this call.
									const openWork =
										tracker.records.some(
											(record) => record.container === index && !record.settled,
										) ||
										tracker.values.some(
											(value) =>
												value.container === index && value.ends.length === 0,
										);
									const second = await containers[index].disposeAsync().then(
										() => "fulfilled",
										(error: unknown) => error,
									);
									const first = await firstCalls[index];
									// While the first call runs, the second gets its result.
									// After it finished, the second call is a no-op.
									if (firstSettled) {
										expect(second).toBe("fulfilled");
									} else if (second !== first) {
										expect(second).toBe("fulfilled");
										expect(openWork, "open work at a no-op call").toBe(false);
									}
								}),
						);
					}
					if (scenario.lookupPick !== undefined) {
						const index = scenario.lookupPick[0] % containers.length;
						const key = specs[scenario.lookupPick[1] % specs.length].key;
						extra.push(
							started[index].promise
								.then(() => s.schedule(Promise.resolve(), "lookup"))
								.then(() => {
									let error: unknown;
									try {
										void containers[index].get(key).catch(() => undefined);
									} catch (caught) {
										error = caught;
									}
									expect(errorCode(error)).toBe("CONTAINER_DISPOSED");
								}),
						);
					}

					const outcomes = await s.waitFor(Promise.all(firstCalls));
					await s.waitFor(Promise.all([...extra, ...resolved]));
					tracker.release.resolve();
					// Let the released cleanup finish and free its slot.
					await s.waitFor(new Promise((resolve) => setTimeout(resolve, 0)));
					await s.waitFor(new Promise((resolve) => setTimeout(resolve, 0)));

					for (const value of tracker.values) {
						expect(
							value.starts.length,
							`${value.spec.key}@${value.container}`,
						).toBeLessThanOrEqual(1);
					}
					checkOrder(tracker.values);
					// No cleanup starts after its disposal reported its result, except
					// below a consumer cleanup that an abort gave up on: that one starts
					// later, and checkOrder() shows that it waits for its consumers.
					const mayStartLate =
						abort &&
						(tracker.hangingKey !== undefined || tracker.slowKey !== undefined);
					for (const value of tracker.values) {
						if (value.starts.length > 0 && !mayStartLate) {
							expect(
								value.starts[0] < tracker.disposalEnd[value.container],
								`${value.spec.key}@${value.container} started after its disposal settled`,
							).toBe(true);
						}
					}
					if (limit !== undefined) {
						expect(tracker.maxRunning).toBeLessThanOrEqual(limit);
					}

					// A disposal reports a rejection that its lifecycle had not yet seen
					// when it started. That time lies between the two times of a record:
					// a factory that failed after the start must be reported, a caller
					// that saw the rejection before the start excludes a report.
					const lateRejections = (
						index: number,
						time: "failedAt" | "rejectedAt",
					) =>
						tracker.records
							.filter(
								(record) =>
									record.container === index &&
									(record[time] ?? 0) > tracker.disposalStart[index],
							)
							.map((record) => (record.error as FactoryFailure).key)
							.sort();
					const contains = (all: string[], part: string[]): boolean => {
						const rest = [...all];
						return part.every((key) => {
							const found = rest.indexOf(key);
							if (found >= 0) {
								rest.splice(found, 1);
							}
							return found >= 0;
						});
					};
					const reason = controller.signal.reason;
					const canGiveUp =
						abort &&
						(tracker.hangingKey !== undefined || tracker.slowKey !== undefined);
					outcomes.forEach((outcome, index) => {
						const errors = errorsOf(outcome);
						if (outcome !== "fulfilled") {
							expect((outcome as { code?: string }).code, String(outcome)).toBe(
								"DISPOSAL_FAILED",
							);
						}
						const reported = errors
							.filter((error) => error instanceof FactoryFailure)
							.map((error) => (error as FactoryFailure).key)
							.sort();
						if (!canGiveUp) {
							expect(
								errors.every((error) => error instanceof FactoryFailure),
							).toBe(true);
							const certain = lateRejections(index, "failedAt");
							const possible = lateRejections(index, "rejectedAt");
							expect(
								contains(reported, certain) && contains(possible, reported),
								`rejections reported by ${index}: ${reported}, at least ${certain}, at most ${possible}`,
							).toBe(true);
							return;
						}
						expect(
							errors.every(
								(error) => error instanceof FactoryFailure || error === reason,
							),
						).toBe(true);
						// A pending factory Promise can become an abort failure instead.
						const expected = lateRejections(index, "rejectedAt");
						expect(reported.every((key) => expected.includes(key))).toBe(true);
						const abortFailures = errors.filter(
							(error) => error === reason,
						).length;
						const neverCleaned = tracker.values.filter(
							(value) => value.container === index && value.starts.length === 0,
						).length;
						expect(neverCleaned).toBeLessThanOrEqual(abortFailures);
					});
					if (!canGiveUp) {
						for (const value of tracker.values) {
							expect(
								value.starts.length,
								`${value.spec.key}@${value.container} cleanups`,
							).toBe(1);
						}
					}
				},
			),
			propertyRuns(200),
		);
	});
});
