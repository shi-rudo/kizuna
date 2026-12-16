import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ContainerBuilder } from "../src";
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
 *   with `CAPTIVE_DEPENDENCY`, and validation reports the same graphs;
 * - a disposed container, and every scope of a disposed root, rejects new
 *   resolutions and new scopes;
 * - a disposal cleans up exactly the values that the container owns, each one
 *   once, each consumer before the owned values that it received, also through
 *   transient values; it never cleans up a transient value.
 *
 * A late value looks up its declared keys only after its creation, so a
 * dependency can be newer than its consumer. Only the declared keys order the
 * cleanup of such a pair.
 */

type Lifetime = "singleton" | "scoped" | "transient";
type Form = "injected" | "locator" | "late";

interface KeySpec {
	readonly key: string;
	readonly lifetime: Lifetime;
	/** The number of registrations; more than one makes the key a group. */
	readonly count: number;
	readonly deps: readonly number[];
	readonly form: Form;
}

interface Run {
	tick: number;
	/** Every value that the run created, in creation order. */
	readonly created: Value[];
}

class Value {
	cleanups = 0;
	start = 0;
	end = 0;
	readonly deps: Value[] = [];
	/** For a late value: looks up the declared keys and records them. */
	connect: (() => void) | undefined;

	constructor(
		readonly spec: KeySpec,
		readonly registration: number,
		received: readonly unknown[],
		private readonly run: Run,
	) {
		this.receive(received);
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

/** True if a lookup of the key from a singleton reaches a scoped key. */
function capturesScoped(specs: readonly KeySpec[], index: number): boolean {
	const spec = specs[index];
	if (spec.lifetime === "scoped") {
		return true;
	}
	return spec.deps.some((dep) => capturesScoped(specs, dep));
}

/** True if resolving the key in a context fails with a captive dependency. */
function failsCaptive(
	specs: readonly KeySpec[],
	index: number,
	inSingleton: boolean,
): boolean {
	const spec = specs[index];
	if (inSingleton && spec.lifetime === "scoped") {
		return true;
	}
	// A late value looks up its keys only when it connects.
	if (spec.form === "late") {
		return false;
	}
	const next = inSingleton || spec.lifetime === "singleton";
	return spec.deps.some((dep) => failsCaptive(specs, dep, next));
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
				form: fc.constantFrom<Form>("injected", "locator", "late"),
			}),
			{ minLength: 1, maxLength: 9 },
		),
	})
	.map(({ captive, keys }) => {
		const specs: KeySpec[] = [];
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
				key: `k${index}`,
				lifetime: entry.lifetime,
				count: entry.count,
				deps,
				form: entry.form,
			});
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

function createBuilder(specs: readonly KeySpec[], run: Run): DynamicBuilder {
	let builder = new ContainerBuilder() as unknown as DynamicBuilder;
	for (const spec of specs) {
		const life = spec.lifetime[0].toUpperCase() + spec.lifetime.slice(1);
		const method =
			spec.count > 1 ? `add${life}Factory` : `register${life}Factory`;
		const depKeys = spec.deps.map((dep) => specs[dep].key);
		for (let registration = 0; registration < spec.count; registration++) {
			if (spec.form === "injected") {
				const factory: DynamicFactory = (...received) =>
					new Value(spec, registration, received, run);
				builder = builder[method](spec.key, depKeys, factory) as DynamicBuilder;
				continue;
			}
			const factory: DynamicFactory = (container) => {
				const resolver = container as DynamicContainer;
				if (spec.form === "locator") {
					return new Value(
						spec,
						registration,
						lookUp(specs, resolver, spec.deps),
						run,
					);
				}
				const value = new Value(spec, registration, [], run);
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
	return builder;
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

/** Each consumer finishes before each owned value it received, also through transients. */
function checkOrder(cleaned: readonly Value[]): void {
	const set = new Set(cleaned);
	for (const consumer of cleaned) {
		const pending = [...consumer.deps];
		const seen = new Set<Value>();
		for (let dep = pending.pop(); dep !== undefined; dep = pending.pop()) {
			if (seen.has(dep)) {
				continue;
			}
			seen.add(dep);
			if (set.has(dep)) {
				expect(
					consumer.end < dep.start,
					`${consumer.spec.key} must finish before ${dep.spec.key} starts`,
				).toBe(true);
			} else if (dep.spec.lifetime === "transient") {
				pending.push(...dep.deps);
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
	checkOrder(cleaned);
}

class Resolve implements fc.AsyncCommand<Model, Model> {
	constructor(
		readonly containerPick: number,
		readonly keyPick: number,
	) {}
	check = () => true;
	async run(model: Model): Promise<void> {
		model.steps++;
		const index = this.containerPick % model.containers.length;
		const container = model.containers[index];
		const keyIndex = this.keyPick % model.specs.length;
		const spec = model.specs[keyIndex];
		const result = attempt(() =>
			spec.count > 1
				? container.real.getAll(spec.key)
				: container.real.get(spec.key),
		);
		if (container.disposed || rootDisposed(model)) {
			expect(errorCode(result.error)).toBe("CONTAINER_DISPOSED");
		} else if (failsCaptive(model.specs, keyIndex, false)) {
			expect(errorCode(result.error)).toBe("CAPTIVE_DEPENDENCY");
		} else {
			expect(result.error).toBeUndefined();
			checkResolved(model, index, spec, result.value);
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
		if (value.spec.deps.length === 0) {
			// Without keys, the late value looks up nothing.
			expect(result.error).toBeUndefined();
		} else if (model.containers[home].disposed || rootDisposed(model)) {
			expect(errorCode(result.error)).toBe("CONTAINER_DISPOSED");
		} else if (
			value.spec.deps.some((dep) =>
				failsCaptive(model.specs, dep, resolvesForSingleton(model, value)),
			)
		) {
			expect(errorCode(result.error)).toBe("CAPTIVE_DEPENDENCY");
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
				async (specs, commands, finalMode) => {
					const run: Run = { tick: 0, created: [] };
					const builder = createBuilder(specs, run);
					const hasCaptive = specs.some(
						(spec) =>
							spec.lifetime === "singleton" &&
							spec.deps.some((dep) => capturesScoped(specs, dep)),
					);
					const issues = (
						builder.validate as unknown as () => readonly {
							code: string;
							serviceKey: string;
						}[]
					)();
					expect(new Set(issues.map((issue) => issue.code))).toEqual(
						new Set(hasCaptive ? ["CAPTIVE_DEPENDENCY"] : []),
					);
					// Validation names each singleton that captures a scoped key.
					expect(new Set(issues.map((issue) => issue.serviceKey))).toEqual(
						new Set(
							specs
								.filter(
									(spec) =>
										spec.lifetime === "singleton" &&
										spec.deps.some((dep) => capturesScoped(specs, dep)),
								)
								.map((spec) => spec.key),
						),
					);
					const root = (
						builder.build as unknown as (options: object) => DynamicContainer
					)({
						validation: hasCaptive ? "deferred" : "eager",
						// The model keeps scoped values in the root.
						rootScopedServices: "allow",
					});
					const model: Model = {
						specs,
						run,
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
