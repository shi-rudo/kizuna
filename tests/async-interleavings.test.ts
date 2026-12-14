import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ContainerBuilder } from "../src";
import { propertyRuns } from "./support/property-runs";

/**
 * Deterministic tests of async interleavings. A scheduler from the
 * property-testing tool decides when each async factory settles, when each
 * cleanup hook finishes, when each disposal starts, and when an abort signal
 * fires. Each case replays from its seed and path.
 *
 * The checks hold for every order that the scheduler picks:
 *
 * - each disposal settles;
 * - a cleanup never starts twice;
 * - inside one container, a dependency starts its cleanup only after each
 *   consumer cleanup that received it has finished;
 * - the limit of concurrent cleanups holds for each disposal;
 * - without an abort, each fulfilled value is cleaned up once, and a rejected
 *   value has no cleanup. A disposal fails only with the factory rejections
 *   that it waited for.
 */

type Lifetime = "singleton" | "scoped";

interface KeySpec {
	readonly key: string;
	readonly lifetime: Lifetime;
	readonly deps: readonly number[];
	readonly rejects: boolean;
}

interface Tracker {
	/** The key whose cleanup never settles, in a case with an abort. */
	readonly hangingKey: string | undefined;
	/** The running cleanups of each container; each disposal has its own limit. */
	readonly running: number[];
	maxRunning: number;
	tick: number;
	readonly values: AsyncValue[];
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
				await new Promise(() => {});
			}
			await this.scheduler.schedule(
				Promise.resolve(),
				`cleanup ${this.spec.key}@${this.container}`,
			);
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

/** A disposal that fails only because it waited for rejected factory Promises. */
function isFactoryRejectionOnly(outcome: unknown): boolean {
	if (outcome === "fulfilled") {
		return true;
	}
	const errors = (outcome as { code?: string; errors?: unknown[] }).errors;
	return (
		(outcome as { code?: string }).code === "DISPOSAL_FAILED" &&
		Array.isArray(errors) &&
		errors.length > 0 &&
		errors.every((error) => error instanceof FactoryFailure)
	);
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
			async (...deps: Promise<AsyncValue>[]) => {
				const container = spec.lifetime === "singleton" ? 0 : containerOf();
				await scheduler.schedule(Promise.resolve(), `create ${spec.key}`);
				const received = await Promise.all(deps);
				if (spec.rejects) {
					throw new FactoryFailure(spec.key);
				}
				return new AsyncValue(spec, container, received, tracker, scheduler);
			},
		);
	}
	return builder.build(
		limit === undefined ? {} : { maxAsyncDisposalConcurrency: limit },
	);
}

const scenarioArbitrary = fc.record({
	specs: graphArbitrary,
	scopeCount: fc.integer({ min: 0, max: 2 }),
	limit: fc.option(fc.integer({ min: 1, max: 3 }), { nil: undefined }),
	/** The root waits for the scopes, as an application should do. */
	rootAfterScopes: fc.boolean(),
	abort: fc.boolean(),
	/** With an abort, the cleanup of this key never settles. */
	hangPick: fc.option(fc.nat(), { nil: undefined }),
});

function checkOrder(values: readonly AsyncValue[]): void {
	for (const consumer of values) {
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

describe("async interleavings of creation and disposal", () => {
	it("keep the cleanup guarantees in every scheduled order", async () => {
		await fc.assert(
			fc.asyncProperty(
				scenarioArbitrary,
				fc.scheduler(),
				async (
					{ specs, scopeCount, limit, rootAfterScopes, abort, hangPick },
					s,
				) => {
					const tracker: Tracker = {
						hangingKey:
							abort && hangPick !== undefined
								? specs[hangPick % specs.length].key
								: undefined,
						running: [],
						maxRunning: 0,
						tick: 0,
						values: [],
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
								resolved.push(container.get(spec.key).catch(() => undefined));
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
					const outcome = (promise: Promise<void>) =>
						promise.then(
							() => "fulfilled",
							(error: unknown) => error,
						);
					const scopeDisposals = containers
						.slice(1)
						.map((scope, index) =>
							s
								.schedule(Promise.resolve(), `dispose scope ${index + 1}`)
								.then(() => outcome(scope.disposeAsync({ signal }))),
						);
					const rootDisposal = (
						rootAfterScopes
							? Promise.all(scopeDisposals)
							: s.schedule(Promise.resolve(), "dispose root")
					).then(() => outcome(root.disposeAsync({ signal })));
					const all = Promise.all([...scopeDisposals, rootDisposal]);

					const outcomes = await s.waitFor(all);
					await s.waitFor(Promise.all(resolved));

					for (const value of tracker.values) {
						expect(
							value.starts.length,
							`${value.spec.key}@${value.container}`,
						).toBeLessThanOrEqual(1);
					}
					checkOrder(tracker.values);
					if (limit !== undefined) {
						expect(tracker.maxRunning).toBeLessThanOrEqual(limit);
					}
					if (!abort) {
						const anyRejects = specs.some((spec) => spec.rejects);
						for (const result of outcomes) {
							if (anyRejects) {
								expect(isFactoryRejectionOnly(result), String(result)).toBe(
									true,
								);
							} else {
								expect(result).toBe("fulfilled");
							}
						}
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
