import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ContainerBuilder, ScopeRequiredError } from "../src";
import { commandReplayPath, propertyRuns } from "./support/property-runs";

/**
 * Model-based test of the lifecycles. A run builds a random graph, then
 * applies a random sequence of resolutions, late lookups, scope starts, and
 * disposals to the real container and to a small model. After each step, it
 * checks the real values against the model:
 *
 * - a singleton exists once per root, a scoped value once per container, and a
 *   transient value is new on each resolution;
 * - a value receives the same dependency values that its container resolves;
 * - no singleton holds a scoped value: a lookup that would capture one fails
 *   with `CAPTIVE_DEPENDENCY`, and validation reports the same graphs for the
 *   declared keys;
 * - a root that rejects scoped services, the default, fails each resolution
 *   that reaches a scoped service with `SCOPE_REQUIRED` and never holds a
 *   scoped value; a root that allows them keeps one value per scoped key;
 * - a disposed container, and every scope of a disposed root, rejects new
 *   resolutions and new scopes;
 * - a disposal cleans up exactly the values that the container owns, each one
 *   once, and never a transient value. A dependency starts its cleanup only
 *   after its consumers finished theirs, also when a cleanup hook is async.
 *
 * A locator factory looks up keys that it does not declare, also keys of later
 * registrations. A late value looks up its declared keys only after its
 * creation, so a dependency can be newer than its consumer. The model orders
 * cleanup by the plan of ADR-011: the declared keys, then the keys that each
 * creation looked up. An observed edge that would close a cycle with the
 * edges before it is dropped, and the observed edges of singleton and scoped
 * registrations come before those of transient registrations. A scope whose
 * own lookups the shared plan dropped puts them before all other observed
 * edges, in the registration order of their consumers; once the root is
 * disposed, it keeps the shared plan.
 */

type Lifetime = "singleton" | "scoped" | "transient";
type Form = "injected" | "locator" | "late";
type RootMode = "reject" | "allow";

interface KeySpec {
	readonly index: number;
	readonly key: string;
	readonly lifetime: Lifetime;
	/** The number of registrations; more than one makes the key a group. */
	readonly count: number;
	/** The keys that a value looks up, in lookup order. */
	readonly deps: readonly number[];
	/**
	 * The keys that the registration declares: all of them for an injected or
	 * late value, a part of them for a locator value.
	 */
	readonly declared: readonly number[];
	readonly form: Form;
	/** The turns that an async cleanup hook waits; 0 for a sync hook only. */
	readonly cleanupTurns: number;
}

interface Run {
	tick: number;
	/** Every value that the run created, in creation order. */
	readonly created: Value[];
	/** The singleton and scoped creations that are running now. */
	creating: number;
}

class Value {
	cleanups = 0;
	start = 0;
	end = 0;
	readonly deps: Value[] = [];
	/** The values that the creation of this value received or looked up. */
	readonly creationDeps: readonly Value[];
	/** For a late value: looks up the declared keys and records them. */
	connect: (() => void) | undefined;

	constructor(
		readonly spec: KeySpec,
		readonly registration: number,
		received: readonly unknown[],
		protected readonly run: Run,
		/** True if a singleton or scoped creation was running at the start. */
		readonly nested = false,
	) {
		this.receive(received);
		this.creationDeps = [...this.deps];
		run.created.push(this);
	}

	receive(received: readonly unknown[]): void {
		this.deps.push(...(received.flat() as Value[]));
	}

	dispose(): void {
		this.cleanups++;
		this.start = ++this.run.tick;
		this.end = ++this.run.tick;
	}
}

/** A value whose async cleanup hook waits some turns before it finishes. */
class AsyncCleanupValue extends Value {
	async [Symbol.asyncDispose](): Promise<void> {
		this.cleanups++;
		this.start = ++this.run.tick;
		for (let turn = 0; turn < this.spec.cleanupTurns; turn++) {
			await Promise.resolve();
		}
		this.end = ++this.run.tick;
	}
}

/** True if a key reaches a key with the predicate along the given edges. */
function reaches(
	specs: readonly KeySpec[],
	from: number,
	edges: (spec: KeySpec) => readonly number[],
	predicate: (spec: KeySpec) => boolean,
): boolean {
	const seen = new Set<number>();
	const pending = [from];
	for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
		if (seen.has(next)) {
			continue;
		}
		seen.add(next);
		if (predicate(specs[next])) {
			return true;
		}
		pending.push(...edges(specs[next]));
	}
	return false;
}

const allLookups = (spec: KeySpec) => spec.deps;
const declaredKeys = (spec: KeySpec) => spec.declared;
/** A late value looks up nothing while it is created. */
const creationLookups = (spec: KeySpec) =>
	spec.form === "late" ? [] : spec.deps;
const isScoped = (spec: KeySpec) => spec.lifetime === "scoped";

/** True if a lookup of the key from a singleton reaches a scoped key. */
const capturesScoped = (
	specs: readonly KeySpec[],
	index: number,
	edges: (spec: KeySpec) => readonly number[] = allLookups,
) => reaches(specs, index, edges, isScoped);

/** True if a singleton reaches a scoped key through any lookup. */
const anySingletonCaptures = (specs: readonly KeySpec[]) =>
	specs.some(
		(spec) =>
			spec.lifetime === "singleton" &&
			spec.deps.some((dep) => capturesScoped(specs, dep)),
	);

/** The singletons whose declared keys reach a scoped key, as validation sees them. */
const declaredCaptives = (specs: readonly KeySpec[]) =>
	specs.filter(
		(spec) =>
			spec.lifetime === "singleton" &&
			spec.declared.some((dep) => capturesScoped(specs, dep, declaredKeys)),
	);

/**
 * The context of a lookup: a singleton creation, a root that rejects scoped
 * services, or any other container.
 */
type Context = "singleton" | "root" | "open";

/**
 * The error code of the first lookup that fails when the key resolves in the
 * context, in lookup order, or undefined. Only a key that is not cached yet
 * runs its lookups, and a failing key never becomes cached.
 */
function rejection(
	specs: readonly KeySpec[],
	index: number,
	context: Context,
): string | undefined {
	const spec = specs[index];
	if (spec.lifetime === "scoped" && context === "singleton") {
		return "CAPTIVE_DEPENDENCY";
	}
	if (spec.lifetime === "scoped" && context === "root") {
		return "SCOPE_REQUIRED";
	}
	const next = spec.lifetime === "singleton" ? "singleton" : context;
	for (const dep of creationLookups(spec)) {
		const code = rejection(specs, dep, next);
		if (code !== undefined) {
			return code;
		}
	}
	return undefined;
}

const graphArbitrary = fc
	.record({
		/** A graph with captive lookups, which only deferred validation builds. */
		captive: fc.oneof(
			{ weight: 3, arbitrary: fc.constant(false) },
			{ weight: 1, arbitrary: fc.constant(true) },
		),
		keys: fc.array(
			fc.record({
				lifetime: fc.constantFrom<Lifetime>("singleton", "scoped", "transient"),
				count: fc.oneof(
					{ weight: 4, arbitrary: fc.constant(1) },
					{ weight: 1, arbitrary: fc.integer({ min: 2, max: 3 }) },
				),
				depPicks: fc.array(fc.nat(), { maxLength: 3 }),
				/** For a locator value: one bit per lookup of an earlier key that it does not declare. */
				hidden: fc.nat({ max: 7 }),
				/**
				 * For a locator value: undeclared lookups of later keys. With late
				 * values, they let observed edges close cycles that the plan breaks.
				 */
				laterPicks: fc.array(fc.nat(), { minLength: 1, maxLength: 3 }),
				/** Locator values make the undeclared lookups, so they come most often. */
				form: fc.oneof(
					{ weight: 1, arbitrary: fc.constant<Form>("injected") },
					{ weight: 2, arbitrary: fc.constant<Form>("locator") },
					{ weight: 1, arbitrary: fc.constant<Form>("late") },
				),
				cleanupTurns: fc.oneof(
					{ weight: 1, arbitrary: fc.constant(0) },
					{ weight: 1, arbitrary: fc.integer({ min: 1, max: 10 }) },
				),
			}),
			{ minLength: 1, maxLength: 9 },
		),
	})
	.map(({ captive, keys }) => {
		let specs: KeySpec[] = [];
		keys.forEach((entry, index) => {
			const allowed = specs
				.map((_, position) => position)
				.filter(
					(position) =>
						captive ||
						entry.lifetime !== "singleton" ||
						!capturesScoped(specs, position),
				);
			const deps =
				allowed.length === 0
					? []
					: [
							...new Set(
								entry.depPicks.map((pick) => allowed[pick % allowed.length]),
							),
						];
			specs.push({
				index,
				key: `k${index}`,
				lifetime: entry.lifetime,
				count: entry.count,
				deps,
				declared:
					entry.form === "locator"
						? deps.filter(
								(_, position) => (entry.hidden & (1 << position)) === 0,
							)
						: deps,
				form: entry.form,
				cleanupTurns: entry.cleanupTurns,
			});
		});
		// A lookup of a later key must not let a creation resolve itself again,
		// and without captive graphs, no singleton may reach a scoped key.
		keys.forEach((entry, index) => {
			for (const pick of entry.laterPicks) {
				const spec = specs[index];
				const later = specs
					.slice(index + 1)
					.map((candidate) => candidate.index)
					.filter((candidate) => !spec.deps.includes(candidate));
				if (spec.form !== "locator" || later.length === 0) {
					return;
				}
				const target = later[pick % later.length];
				const extended = specs.map((candidate) =>
					candidate === spec
						? { ...spec, deps: [...spec.deps, target] }
						: candidate,
				);
				if (
					!reaches(
						extended,
						target,
						creationLookups,
						(candidate) => candidate.index === index,
					) &&
					(captive || !anySingletonCaptures(extended))
				) {
					specs = extended;
				}
			}
		});
		return specs;
	});

interface DynamicContainer {
	get(key: string): unknown;
	getAll(key: string): unknown[];
	startScope(): DynamicContainer;
	dispose(): void;
	disposeAsync(): Promise<void>;
}

type DynamicFactory = (...args: unknown[]) => unknown;

interface DynamicBuilder {
	[method: string]: (
		key: string,
		...rest: unknown[]
	) => DynamicBuilder | DynamicContainer;
}

const lookUp = (
	specs: readonly KeySpec[],
	resolver: DynamicContainer,
	deps: readonly number[],
) =>
	deps.map((dep) =>
		specs[dep].count > 1
			? resolver.getAll(specs[dep].key)
			: resolver.get(specs[dep].key),
	);

/**
 * A transient key that each injected singleton and scoped registration
 * declares first. Its resolution marks the start of such a creation, which
 * the model needs: a transient value created inside it passes its lookups on
 * to the creation. The key has no lookups, so it adds no order between the
 * other registrations.
 */
const creationMark = "creationMark";

function createBuilder(specs: readonly KeySpec[], run: Run): DynamicBuilder {
	let builder = new ContainerBuilder() as unknown as DynamicBuilder;
	const create = (
		spec: KeySpec,
		registration: number,
		received: readonly unknown[],
		nested = false,
	) =>
		spec.cleanupTurns > 0
			? new AsyncCleanupValue(spec, registration, received, run, nested)
			: new Value(spec, registration, received, run, nested);
	for (const spec of specs) {
		const life = spec.lifetime[0].toUpperCase() + spec.lifetime.slice(1);
		const method =
			spec.count > 1 ? `add${life}Factory` : `register${life}Factory`;
		const cached = spec.lifetime !== "transient";
		const depKeys = spec.declared.map((dep) => specs[dep].key);
		for (let registration = 0; registration < spec.count; registration++) {
			if (spec.form === "injected") {
				const factory: DynamicFactory = (...received) => {
					if (!cached) {
						return create(spec, registration, received);
					}
					run.creating--;
					return create(spec, registration, received.slice(1));
				};
				builder = builder[method](
					spec.key,
					cached ? [creationMark, ...depKeys] : depKeys,
					factory,
				) as DynamicBuilder;
				continue;
			}
			const factory: DynamicFactory = (container) => {
				const resolver = container as DynamicContainer;
				if (spec.form === "locator") {
					const nested = run.creating > 0;
					if (cached) {
						run.creating++;
					}
					try {
						return create(
							spec,
							registration,
							lookUp(specs, resolver, spec.deps),
							nested,
						);
					} finally {
						if (cached) {
							run.creating--;
						}
					}
				}
				const value = create(spec, registration, []);
				value.connect = () => {
					value.connect = undefined;
					value.receive(lookUp(specs, resolver, spec.deps));
				};
				return value;
			};
			builder = builder[method](
				spec.key,
				factory,
				...depKeys,
			) as DynamicBuilder;
		}
	}
	return builder.registerTransientFactory(creationMark, () => {
		run.creating++;
		return creationMark;
	}) as DynamicBuilder;
}

interface ContainerModel {
	readonly real: DynamicContainer;
	disposed: boolean;
	/** The scoped values of this container, by key, one per registration. */
	readonly scoped: Map<string, Value[]>;
}

interface Model {
	readonly specs: readonly KeySpec[];
	readonly run: Run;
	/** Whether the root rejects scoped services or keeps one value of each. */
	readonly rootMode: RootMode;
	readonly containers: ContainerModel[];
	readonly singletons: Map<string, Value[]>;
	/** Every value seen so far, with the cleanups that the model expects. */
	readonly expected: Map<Value, number>;
	/** The container that resolved each value. A singleton belongs to the root. */
	readonly home: Map<Value, number>;
	/** The container that owns each singleton and scoped value until it is disposed. */
	readonly owner: Map<Value, number>;
	/**
	 * The transient values that a singleton creation created. Their factory
	 * resolves through the singleton resolver, not through a scope.
	 */
	readonly forSingleton: Set<Value>;
	/** Values that a failed step created, whose context the model does not know. */
	readonly orphans: Set<Value>;
	/** The steps run so far; the root closes only late in a sequence. */
	steps: number;
}

const rootDisposed = (model: Model) => model.containers[0].disposed;

/** The context in which a container resolves a key for a caller. */
const contextOf = (model: Model, containerIndex: number): Context =>
	containerIndex === 0 && model.rootMode === "reject" ? "root" : "open";

function errorCode(error: unknown): string | undefined {
	const code = (error as { code?: string } | undefined)?.code;
	const causeCode = (error as { cause?: { code?: string } } | undefined)?.cause
		?.code;
	return code === "SERVICE_RESOLUTION_FAILED" ? causeCode : code;
}

function attempt(run: () => unknown): { value?: unknown; error?: unknown } {
	try {
		return { value: run() };
	} catch (error) {
		return { error: error ?? new Error("undefined thrown") };
	}
}

/** Checks a returned value or group against the model, and records new values. */
function checkResolved(
	model: Model,
	containerIndex: number,
	spec: KeySpec,
	result: unknown,
	inSingleton = false,
): void {
	const values = spec.count > 1 ? (result as Value[]) : [result as Value];
	expect(values.map((value) => value.registration)).toEqual(
		Array.from({ length: spec.count }, (_, index) => index),
	);
	for (const value of values) {
		checkValue(model, containerIndex, spec, value, inSingleton);
	}
}

/** Records a value that the model has not seen; fails for a second singleton or scoped value. */
function adopt(model: Model, containerIndex: number, value: Value): void {
	const spec = value.spec;
	const home = spec.lifetime === "singleton" ? 0 : containerIndex;
	model.expected.set(value, 0);
	model.home.set(value, home);
	if (spec.lifetime === "transient") {
		return;
	}
	expect(
		spec.lifetime === "scoped" && home === 0 && model.rootMode === "reject",
		`a root that rejects scoped services created ${spec.key}`,
	).toBe(false);
	const slots =
		spec.lifetime === "singleton"
			? model.singletons
			: model.containers[home].scoped;
	const stored = slots.get(spec.key) ?? [];
	expect(
		stored[value.registration],
		`a second ${spec.lifetime} value for ${spec.key}`,
	).toBeUndefined();
	stored[value.registration] = value;
	slots.set(spec.key, stored);
	model.owner.set(value, home);
}

function checkValue(
	model: Model,
	containerIndex: number,
	spec: KeySpec,
	value: Value,
	inSingleton: boolean,
): void {
	expect(value.spec).toBe(spec);
	if (model.expected.has(value)) {
		expect(spec.lifetime, `transient ${spec.key} must be new`).not.toBe(
			"transient",
		);
		const slots =
			spec.lifetime === "singleton"
				? model.singletons
				: model.containers[containerIndex].scoped;
		expect(
			slots.get(spec.key)?.[value.registration],
			`${spec.lifetime} ${spec.key} must come from this container`,
		).toBe(value);
		return;
	}
	adopt(model, containerIndex, value);
	if (inSingleton && spec.lifetime === "transient") {
		model.forSingleton.add(value);
	}
	if (spec.form === "late") {
		expect(value.deps).toEqual([]);
		return;
	}
	checkDeps(model, value);
}

/** Checks the received values of a new or newly connected value. */
function checkDeps(model: Model, value: Value): void {
	const spec = value.spec;
	const depContainer = model.home.get(value) as number;
	const inSingleton = resolvesForSingleton(model, value);
	let offset = 0;
	for (const dep of spec.deps) {
		const depSpec = model.specs[dep];
		const received = value.deps.slice(offset, offset + depSpec.count);
		offset += depSpec.count;
		checkResolved(
			model,
			depContainer,
			depSpec,
			depSpec.count === 1 ? received[0] : received,
			inSingleton,
		);
	}
	expect(offset).toBe(value.deps.length);
}

/** True if the value resolves its keys through the singleton resolver. */
function resolvesForSingleton(model: Model, value: Value): boolean {
	return value.spec.lifetime === "singleton" || model.forSingleton.has(value);
}

/** Adopts the values that a failed step created, for example before a captive lookup failed. */
function adoptOrphans(model: Model, containerIndex: number): void {
	for (const value of model.run.created) {
		if (!model.expected.has(value)) {
			adopt(model, containerIndex, value);
			model.orphans.add(value);
		}
	}
}

/** No singleton holds a scoped value, directly or through a transient value. */
function checkNoCapturedScope(model: Model): void {
	const holdsScoped = (value: Value, seen: Set<Value>): boolean =>
		value.deps.some((dep) => {
			if (seen.has(dep)) {
				return false;
			}
			seen.add(dep);
			return (
				dep.spec.lifetime === "scoped" ||
				(dep.spec.lifetime === "transient" && holdsScoped(dep, seen))
			);
		});
	for (const value of model.run.created) {
		if (value.spec.lifetime === "singleton") {
			expect(
				holdsScoped(value, new Set()),
				`singleton ${value.spec.key} holds a scoped value`,
			).toBe(false);
		}
	}
}

function checkCleanups(model: Model): void {
	for (const [value, count] of model.expected) {
		expect(value.cleanups, `cleanups of ${value.spec.key}`).toBe(count);
	}
}

/** The registration index of the first registration of each key. */
function registrationOffsets(specs: readonly KeySpec[]): readonly number[] {
	let next = 0;
	return specs.map((spec) => {
		const offset = next;
		next += spec.count;
		return offset;
	});
}

/** Adds the keys that `value` looked up, also through the values that `through` accepts. */
function collect(
	value: Value,
	through: (dep: Value) => boolean,
	keys: Set<number>,
): Set<number> {
	for (const dep of value.creationDeps) {
		keys.add(dep.spec.index);
		if (through(dep)) {
			collect(dep, through, keys);
		}
	}
	return keys;
}

/**
 * The keys that each registration observed, by registration index. A
 * singleton or scoped creation observes each key that it looked up, also
 * through the transient values that it created. A transient locator value
 * observes its lookups for its own registration: inside a singleton or scoped
 * creation also through the transient values that it created, outside of one
 * only through injected transient values, whose lookups reach it directly.
 * Only a creation that succeeded counts; each created value is one.
 */
function observedKeys(model: Model): Set<number>[] {
	const offsets = registrationOffsets(model.specs);
	const observed = model.specs.flatMap((spec) =>
		Array.from({ length: spec.count }, () => new Set<number>()),
	);
	for (const value of model.run.created) {
		const spec = value.spec;
		const transient = spec.lifetime === "transient";
		if (transient && spec.form !== "locator") {
			continue;
		}
		const through =
			!transient || value.nested
				? (dep: Value) => dep.spec.lifetime === "transient"
				: (dep: Value) =>
						dep.spec.lifetime === "transient" && dep.spec.form === "injected";
		collect(value, through, observed[offsets[spec.index] + value.registration]);
	}
	return observed;
}

/**
 * The disposal plan of ADR-011 as a function: true if the cleanup of the
 * first registration must finish before the second one starts. Declared edges
 * come first. Then the observed edges of singleton and scoped registrations,
 * then those of transient registrations, each in registration order; an
 * observed edge that would close a cycle is dropped.
 */
function disposalOrder(
	model: Model,
	preferred: readonly (readonly [number, number])[] = [],
): {
	before: (from: number, to: number) => boolean;
	dropped: Set<string>;
} {
	const { specs } = model;
	const offsets = registrationOffsets(specs);
	const registrationsOf = (key: number) =>
		Array.from(
			{ length: specs[key].count },
			(_, registration) => offsets[key] + registration,
		);
	const specOf = specs.flatMap((spec) =>
		Array.from({ length: spec.count }, () => spec),
	);
	const edges = specOf.map(
		(spec) => new Set(spec.declared.flatMap(registrationsOf)),
	);
	const follows = (from: number, to: number): boolean => {
		const seen = new Set<number>();
		const pending = [from];
		for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
			if (next === to) {
				return true;
			}
			if (!seen.has(next)) {
				seen.add(next);
				pending.push(...edges[next]);
			}
		}
		return false;
	};
	const dropped = new Set<string>();
	const addObserved = (consumer: number, key: number): void => {
		for (const dependency of registrationsOf(key)) {
			if (edges[consumer].has(dependency)) {
				continue;
			}
			if (follows(dependency, consumer)) {
				dropped.add(`${consumer}>${key}`);
			} else {
				edges[consumer].add(dependency);
			}
		}
	};
	for (const [consumer, key] of preferred) {
		addObserved(consumer, key);
	}
	const observed = observedKeys(model);
	for (const transient of [false, true]) {
		specOf.forEach((spec, consumer) => {
			if ((spec.lifetime === "transient") === transient) {
				for (const key of observed[consumer]) {
					addObserved(consumer, key);
				}
			}
		});
	}
	return { before: (from, to) => from !== to && follows(from, to), dropped };
}

/**
 * The order for the values that a container cleans. A scope and the root keep
 * the order of their own lookups when the shared plan dropped one of them.
 */
function orderFor(
	model: Model,
	container: number,
	cleaned: readonly Value[],
): (from: number, to: number) => boolean {
	const shared = disposalOrder(model);
	// After the root released its registrations, a scope has only the shared plan.
	if (container !== 0 && model.containers[0].disposed) {
		return shared.before;
	}
	const offsets = registrationOffsets(model.specs);
	const own = cleaned.flatMap((value) =>
		[
			...collect(
				value,
				(dep) => dep.spec.lifetime === "transient",
				new Set<number>(),
			),
		].map(
			(key) => [offsets[value.spec.index] + value.registration, key] as const,
		),
	);
	// Own lookups follow the registration order of their consumers.
	own.sort((left, right) => left[0] - right[0]);
	return own.some(([consumer, key]) => shared.dropped.has(`${consumer}>${key}`))
		? disposalOrder(model, own).before
		: shared.before;
}

/** Each consumer in the plan finishes its cleanup before a dependency starts. */
function checkOrder(
	model: Model,
	container: number,
	cleaned: readonly Value[],
): void {
	const offsets = registrationOffsets(model.specs);
	const indexOf = (value: Value) =>
		offsets[value.spec.index] + value.registration;
	const before = orderFor(model, container, cleaned);
	for (const consumer of cleaned) {
		for (const dep of cleaned) {
			if (before(indexOf(consumer), indexOf(dep))) {
				expect(
					consumer.end < dep.start,
					`${consumer.spec.key} must finish before ${dep.spec.key} starts`,
				).toBe(true);
			}
		}
	}
}

async function disposeContainer(
	model: Model,
	index: number,
	mode: "sync" | "async",
): Promise<void> {
	const container = model.containers[index];
	if (mode === "sync") {
		container.real.dispose();
	} else {
		await container.real.disposeAsync();
	}
	if (container.disposed) {
		checkCleanups(model);
		return;
	}
	container.disposed = true;
	const cleaned = [...model.owner]
		.filter(([, owner]) => owner === index)
		.map(([value]) => value);
	for (const value of cleaned) {
		model.expected.set(value, (model.expected.get(value) ?? 0) + 1);
		model.owner.delete(value);
	}
	checkCleanups(model);
	checkOrder(model, index, cleaned);
}

class Resolve implements fc.AsyncCommand<Model, Model> {
	constructor(
		readonly containerPick: number,
		readonly keyPick: number,
	) {}
	check = () => true;
	async run(model: Model): Promise<void> {
		model.steps++;
		model.run.creating = 0;
		const index = this.containerPick % model.containers.length;
		const container = model.containers[index];
		const keyIndex = this.keyPick % model.specs.length;
		const spec = model.specs[keyIndex];
		const createdBefore = model.run.created.length;
		const result = attempt(() =>
			spec.count > 1
				? container.real.getAll(spec.key)
				: container.real.get(spec.key),
		);
		const expected = rejection(model.specs, keyIndex, contextOf(model, index));
		const open = !container.disposed && !rootDisposed(model);
		if (!open) {
			expect(errorCode(result.error)).toBe("CONTAINER_DISPOSED");
		} else if (expected !== undefined) {
			expect(errorCode(result.error)).toBe(expected);
		} else {
			expect(result.error).toBeUndefined();
			checkResolved(model, index, spec, result.value);
		}
		if (open && expected === "SCOPE_REQUIRED") {
			expect(result.error).toBeInstanceOf(ScopeRequiredError);
			const created = model.run.created.slice(createdBefore);
			// A lookup of a scoped key, also of a group, creates nothing.
			expect(spec.lifetime === "scoped" ? created : []).toEqual([]);
			expect(
				created.filter((value) => value.spec.lifetime === "scoped"),
			).toEqual([]);
		}
		adoptOrphans(model, index);
		checkNoCapturedScope(model);
		checkCleanups(model);
	}
	toString = () => `resolve(${this.containerPick}, ${this.keyPick})`;
}

/** Lets a late value look up its declared keys. */
class Connect implements fc.AsyncCommand<Model, Model> {
	constructor(readonly valuePick: number) {}
	check = () => true;
	async run(model: Model): Promise<void> {
		model.steps++;
		model.run.creating = 0;
		const late = [...model.expected.keys()].filter(
			(candidate) =>
				candidate.connect !== undefined && !model.orphans.has(candidate),
		);
		if (late.length === 0) {
			return;
		}
		const value = late[this.valuePick % late.length];
		const home = model.home.get(value) as number;
		const before = value.deps.length;
		const result = attempt(() => value.connect?.());
		const context = resolvesForSingleton(model, value)
			? "singleton"
			: contextOf(model, home);
		const expected = value.spec.deps
			.map((dep) => rejection(model.specs, dep, context))
			.find((code) => code !== undefined);
		if (value.spec.deps.length === 0) {
			// Without keys, the late value looks up nothing.
			expect(result.error).toBeUndefined();
		} else if (model.containers[home].disposed || rootDisposed(model)) {
			expect(errorCode(result.error)).toBe("CONTAINER_DISPOSED");
		} else if (expected !== undefined) {
			expect(errorCode(result.error)).toBe(expected);
			if (expected === "SCOPE_REQUIRED") {
				expect(result.error).toBeInstanceOf(ScopeRequiredError);
			}
		} else {
			expect(result.error).toBeUndefined();
			expect(before).toBe(0);
			checkDeps(model, value);
		}
		adoptOrphans(model, home);
		checkNoCapturedScope(model);
		checkCleanups(model);
	}
	toString = () => `connect(${this.valuePick})`;
}

class StartScope implements fc.AsyncCommand<Model, Model> {
	constructor(readonly parentPick: number) {}
	check = (model: Readonly<Model>) => model.containers.length < 6;
	async run(model: Model): Promise<void> {
		model.steps++;
		const parent = model.containers[this.parentPick % model.containers.length];
		const result = attempt(() => parent.real.startScope());
		if (parent.disposed || rootDisposed(model)) {
			expect(errorCode(result.error)).toBe("CONTAINER_DISPOSED");
			return;
		}
		expect(result.error).toBeUndefined();
		model.containers.push({
			real: result.value as DynamicContainer,
			disposed: false,
			scoped: new Map(),
		});
	}
	toString = () => `startScope(${this.parentPick})`;
}

class Dispose implements fc.AsyncCommand<Model, Model> {
	constructor(
		readonly containerPick: number,
		readonly mode: "sync" | "async",
		readonly root: boolean,
	) {}
	check = (model: Readonly<Model>) => !this.root || model.steps >= 30;
	async run(model: Model): Promise<void> {
		model.steps++;
		const scopes = model.containers.length - 1;
		if (!this.root && scopes === 0) {
			return;
		}
		const index = this.root ? 0 : 1 + (this.containerPick % scopes);
		await disposeContainer(model, index, this.mode);
	}
	toString = () =>
		`dispose(${this.root ? "root" : this.containerPick}, ${this.mode})`;
}

const modeArbitrary = fc.constantFrom<"sync" | "async">("sync", "async");
const resolveArbitrary = fc
	.tuple(fc.nat(), fc.nat())
	.map(([container, key]) => new Resolve(container, key));
const connectArbitrary = fc.nat().map((value) => new Connect(value));
const startScopeArbitrary = fc.nat().map((parent) => new StartScope(parent));
const disposeScopeArbitrary = fc
	.tuple(fc.nat(), modeArbitrary)
	.map(([container, mode]) => new Dispose(container, mode, false));
const disposeRootArbitrary = modeArbitrary.map(
	(mode) => new Dispose(0, mode, true),
);

/** Resolutions are the most frequent step; the root closes only after 30 steps. */
const commandArbitraries = [
	...Array.from({ length: 6 }, () => resolveArbitrary),
	connectArbitrary,
	connectArbitrary,
	startScopeArbitrary,
	startScopeArbitrary,
	disposeScopeArbitrary,
	disposeScopeArbitrary,
	disposeRootArbitrary,
];

describe("the lifecycle model", () => {
	it("matches the container for random graphs and operation sequences", async () => {
		await fc.assert(
			fc.asyncProperty(
				graphArbitrary,
				fc.commands(commandArbitraries, {
					maxCommands: 60,
					size: "medium",
					...commandReplayPath(),
				}),
				modeArbitrary,
				fc.constantFrom<RootMode>("reject", "allow"),
				async (specs, commands, finalMode, rootMode) => {
					const run: Run = { tick: 0, created: [], creating: 0 };
					const builder = createBuilder(specs, run);
					const captives = declaredCaptives(specs);
					const issues = (
						builder.validate as unknown as () => readonly {
							code: string;
							serviceKey: string;
						}[]
					)();
					// Validation sees the declared keys only.
					expect(new Set(issues.map((issue) => issue.code))).toEqual(
						new Set(captives.length > 0 ? ["CAPTIVE_DEPENDENCY"] : []),
					);
					// Validation names each singleton that captures a scoped key.
					expect(new Set(issues.map((issue) => issue.serviceKey))).toEqual(
						new Set(captives.map((spec) => spec.key)),
					);
					const root = (
						builder.build as unknown as (options: object) => DynamicContainer
					)({
						validation: captives.length > 0 ? "deferred" : "eager",
						// The default rejects scoped services on the root.
						...(rootMode === "allow" ? { rootScopedServices: "allow" } : {}),
					});
					const model: Model = {
						specs,
						run,
						rootMode,
						containers: [{ real: root, disposed: false, scoped: new Map() }],
						singletons: new Map(),
						expected: new Map(),
						home: new Map(),
						owner: new Map(),
						forSingleton: new Set(),
						orphans: new Set(),
						steps: 0,
					};
					await fc.asyncModelRun(() => ({ model, real: model }), commands);

					// Close every scope first, then the root.
					for (let index = model.containers.length - 1; index >= 0; index--) {
						await disposeContainer(model, index, finalMode);
					}
					expect(model.owner.size).toBe(0);
					for (const [value, count] of model.expected) {
						expect(count).toBe(value.spec.lifetime === "transient" ? 0 : 1);
					}
				},
			),
			propertyRuns(300),
		);
	});
});
