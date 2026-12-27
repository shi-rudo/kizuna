import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ContainerBuilder } from "../src";
import { resolutions } from "../src/core/services/resolution-log";
import { propertyRuns } from "./support/property-runs";
import { unhandledRejectionsOf } from "./support/unhandled-rejections";

/**
 * Random service graphs with cached and transient Promises, factories that
 * throw, and lookups in any order. Two rules must hold for all of them:
 * no rejection ends the process when every receiver handles what it gets, and
 * an ignored rejection that a receiver got stays visible.
 */

type Lifetime = "singleton" | "scoped" | "transient";
type Behaviour =
	| "object"
	| "resolve"
	| "reject"
	| "pending"
	| "throw"
	| "alias"
	| "async"
	| "close";

interface Spec {
	readonly lifetime: Lifetime;
	readonly behaviour: Behaviour;
	readonly lookups: readonly number[];
	readonly declared: boolean;
	/** How often a throwing factory throws before it succeeds. */
	readonly failures: number;
	/** True when the service also looks up all members of the group. */
	readonly group: boolean;
}

/** Members of one multi-registration key. They may depend on `s0` only. */
interface Graph {
	readonly services: readonly Spec[];
	readonly members: readonly Spec[];
}

type Operation =
	| { readonly kind: "get"; readonly service: number; readonly scope: number }
	| { readonly kind: "wait"; readonly turns: number }
	| { readonly kind: "settle"; readonly ok: boolean }
	| { readonly kind: "dispose"; readonly scope: number };

interface Mode {
	/** True when every receiver handles the Promises that it gets. */
	readonly handles: boolean;
}

type Factory = (...args: unknown[]) => unknown;
interface Resolver {
	get(key: string): unknown;
	getAll(key: string): unknown[];
}
interface Builder {
	registerSingletonFactory(...args: unknown[]): Builder;
	registerScopedFactory(...args: unknown[]): Builder;
	registerTransientFactory(...args: unknown[]): Builder;
	addSingletonFactory(...args: unknown[]): Builder;
	addScopedFactory(...args: unknown[]): Builder;
	addTransientFactory(...args: unknown[]): Builder;
	build(options: object): Root;
}
interface Root extends Resolver {
	startScope(): Scope;
}
interface Scope extends Resolver {
	disposeAsync(): Promise<void>;
}

const ignore = (value: unknown): void => {
	if (value instanceof Promise) {
		value.catch(() => {});
	}
};

async function run(
	{ services, members }: Graph,
	operations: readonly Operation[],
	mode: Mode,
): Promise<void> {
	const pending: PromiseWithResolvers<unknown>[] = [];
	/** Promises that a caller or a cached service keeps. */
	const kept = new Set<Promise<unknown>>();
	/** Promises that the running top-level lookup gave to transient services. */
	let keptByTransients: Promise<unknown>[] = [];
	const specs = [...services, ...members];
	const remaining = specs.map((spec) => spec.failures);
	let current: Scope | undefined;

	const keep = (
		values: unknown[],
		into: { add(v: Promise<unknown>): void },
	) => {
		for (const value of values) {
			if (value instanceof Promise) {
				into.add(value);
			}
		}
	};
	const holderOf = (spec: Spec) =>
		spec.lifetime === "transient"
			? { add: (v: Promise<unknown>) => void keptByTransients.push(v) }
			: kept;

	const factoryFor = (spec: Spec, index: number): Factory => {
		return (...args: unknown[]) => {
			const values: unknown[] = spec.declared ? args.flat() : [];
			try {
				if (!spec.declared) {
					const provider = args[0] as Resolver;
					for (const dependency of spec.lookups) {
						values.push(provider.get(`s${dependency}`));
					}
					if (spec.group) {
						values.push(...provider.getAll("g"));
					}
				}
				if (spec.behaviour === "throw" && remaining[index] > 0) {
					remaining[index]--;
					throw new Error(`throw s${index}`);
				}
			} catch (error) {
				// An async factory must handle what it looked up.
				if (spec.behaviour === "async") {
					values.forEach(ignore);
				}
				throw error;
			}
			if (spec.behaviour === "async") {
				return Promise.all(values).then(() => ({ index }));
			}
			if (spec.behaviour === "close") {
				current?.disposeAsync().catch(() => {});
			}
			keep(values, holderOf(spec));
			switch (spec.behaviour) {
				case "resolve":
					return Promise.resolve({ index });
				case "reject":
					return Promise.reject(new Error(`reject s${index}`));
				case "pending": {
					const deferred = Promise.withResolvers<unknown>();
					pending.push(deferred);
					return deferred.promise;
				}
				case "alias":
					return values[0] ?? { index };
				default:
					return { index };
			}
		};
	};

	let builder = new ContainerBuilder() as unknown as Builder;
	specs.forEach((spec, index) => {
		const member = index >= services.length;
		const lifetime = {
			singleton: "Singleton",
			scoped: "Scoped",
			transient: "Transient",
		}[spec.lifetime];
		const register =
			`${member ? "add" : "register"}${lifetime}Factory` as "registerSingletonFactory";
		const key = member ? "g" : `s${index}`;
		const dependencies = [
			...spec.lookups.map((dependency) => `s${dependency}`),
			...(spec.group ? ["g"] : []),
		];
		const factory = factoryFor(spec, index);
		builder = spec.declared
			? builder[register](key, dependencies, factory)
			: builder[register](key, factory);
	});
	const root = builder.build({
		validation: "deferred",
		rootScopedServices: "allow",
	});
	const scopes = [root.startScope(), root.startScope()];

	const unhandledPromises = new Set<Promise<unknown>>();
	const track = (_: unknown, promise: Promise<unknown>) => {
		unhandledPromises.add(promise);
	};
	// The check below handles rejections late, which Node.js would warn about.
	const handledLate = () => {};
	process.on("rejectionHandled", handledLate);
	const unhandled = await unhandledRejectionsOf(async () => {
		process.on("unhandledRejection", track);
		for (const operation of operations) {
			switch (operation.kind) {
				case "get": {
					current = scopes[operation.scope];
					keptByTransients = [];
					try {
						const target = operation.service % (services.length + 1);
						const values =
							target < services.length
								? [current.get(`s${target}`)]
								: current.getAll("g");
						keep([...values, ...keptByTransients], kept);
					} catch {
						// The factory threw, or the scope is disposed.
					}
					if (mode.handles) {
						kept.forEach(ignore);
						keptByTransients.forEach(ignore);
					}
					// No resolution is open, and the log is empty.
					expect([resolutions.open, resolutions.received.length]).toEqual([
						0, 0,
					]);
					break;
				}
				case "wait":
					for (let turn = 0; turn < operation.turns; turn++) {
						await Promise.resolve();
					}
					break;
				case "settle": {
					const next = pending.shift();
					if (operation.ok) {
						next?.resolve({});
					} else {
						next?.reject(new Error("settled"));
					}
					break;
				}
				case "dispose":
					scopes[operation.scope].disposeAsync().catch(() => {});
					break;
			}
		}
		for (const rest of pending) {
			rest.reject(new Error("never settled"));
		}
	});
	process.off("unhandledRejection", track);
	process.off("rejectionHandled", handledLate);

	if (mode.handles) {
		expect(unhandled.map(String)).toEqual([]);
		return;
	}
	for (const promise of kept) {
		const rejected = await promise.then(
			() => false,
			() => true,
		);
		if (rejected) {
			expect(unhandledPromises.has(promise), "an ignored rejection").toBe(true);
		}
	}
}

const specArbitrary = (
	index: number,
	behaviours: readonly Behaviour[],
	group: fc.Arbitrary<boolean> = fc.constant(false),
): fc.Arbitrary<Spec> =>
	fc.record({
		lifetime: fc.constantFrom<Lifetime>("singleton", "scoped", "transient"),
		behaviour: fc.constantFrom(...behaviours),
		lookups:
			index === 0
				? fc.constant([])
				: fc.array(fc.nat(index - 1), { maxLength: 3 }),
		declared: fc.boolean(),
		failures: fc.integer({ min: 1, max: 2 }),
		group,
	});

const graphArbitrary = (
	behaviours: readonly Behaviour[],
): fc.Arbitrary<Graph> =>
	fc.record({
		services: fc
			.integer({ min: 2, max: 6 })
			.chain((size) =>
				fc.tuple(
					...Array.from({ length: size }, (_, index) =>
						specArbitrary(
							index,
							behaviours,
							index === 0 ? fc.constant(false) : fc.boolean(),
						),
					),
				),
			),
		members: fc.array(specArbitrary(1, behaviours), {
			minLength: 1,
			maxLength: 3,
		}),
	});

const getArbitrary = fc.record({
	kind: fc.constant("get" as const),
	service: fc.nat(6),
	scope: fc.nat(1),
});
const waitArbitrary = fc.record({
	kind: fc.constant("wait" as const),
	turns: fc.integer({ min: 1, max: 6 }),
});
const settleArbitrary = fc.record({
	kind: fc.constant("settle" as const),
	ok: fc.boolean(),
});
const disposeArbitrary = fc.record({
	kind: fc.constant("dispose" as const),
	scope: fc.nat(1),
});

describe("cached and transient Promises in random graphs", () => {
	it("never go unhandled when every receiver handles them", async () => {
		await fc.assert(
			fc.asyncProperty(
				graphArbitrary([
					"object",
					"resolve",
					"reject",
					"pending",
					"throw",
					"alias",
					"async",
					"close",
				]),
				fc.array(
					fc.oneof(
						{ weight: 6, arbitrary: getArbitrary },
						{ weight: 2, arbitrary: waitArbitrary },
						{ weight: 1, arbitrary: settleArbitrary },
						{ weight: 1, arbitrary: disposeArbitrary },
					),
					{ maxLength: 20 },
				),
				(graph, operations) => run(graph, operations, { handles: true }),
			),
			propertyRuns(300),
		);
	});

	it("stay visible when a receiver ignores them", async () => {
		await fc.assert(
			fc.asyncProperty(
				// A transient alias gives a shared Promise the treatment of its
				// own, which the documentation states as a limit.
				graphArbitrary(["object", "resolve", "reject", "pending", "throw"]),
				fc.array(
					fc.oneof(
						{ weight: 6, arbitrary: getArbitrary },
						{ weight: 2, arbitrary: waitArbitrary },
						{ weight: 1, arbitrary: settleArbitrary },
					),
					{ maxLength: 20 },
				),
				(graph, operations) => run(graph, operations, { handles: false }),
			),
			propertyRuns(300),
		);
	});
});
