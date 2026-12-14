import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ContainerBuilder } from "../src";
import { commandReplayPath, propertyRuns } from "./support/property-runs";

/**
 * Model-based test of the lifecycles. A run builds a random valid graph, then
 * applies a random sequence of resolutions, scope starts, and disposals to the
 * real container and to a small model. After each step, it checks the real
 * values against the model:
 *
 * - a singleton exists once per root, a scoped value once per container, and a
 *   transient value is new on each resolution;
 * - a value receives the same dependency values that its container resolves;
 * - a disposed container, and every scope of a disposed root, rejects new
 *   resolutions and new scopes;
 * - a disposal cleans up exactly the values that the container owns, each one
 *   once, each consumer before the values it received; it never cleans up a
 *   transient value.
 */

type Lifetime = "singleton" | "scoped" | "transient";

interface KeySpec {
	readonly key: string;
	readonly lifetime: Lifetime;
	/** The number of registrations; more than one makes the key a group. */
	readonly count: number;
	readonly deps: readonly number[];
	/** Injected factory, or a factory that looks up its keys through the container. */
	readonly form: "injected" | "locator";
}

class Value {
	cleanups = 0;
	start = 0;
	end = 0;
	readonly deps: Value[];

	constructor(
		readonly spec: KeySpec,
		readonly registration: number,
		received: readonly unknown[],
		private readonly clock: { tick: number },
	) {
		this.deps = received.flat() as Value[];
	}

	dispose(): void {
		this.cleanups++;
		this.start = ++this.clock.tick;
		this.end = ++this.clock.tick;
	}
}

/** A valid graph: a singleton depends only on singletons, a transient on no scoped key. */
const graphArbitrary = fc
	.array(
		fc.record({
			lifetime: fc.constantFrom<Lifetime>("singleton", "scoped", "transient"),
			count: fc.oneof(
				{ weight: 4, arbitrary: fc.constant(1) },
				{ weight: 1, arbitrary: fc.integer({ min: 2, max: 3 }) },
			),
			depPicks: fc.array(fc.nat(), { maxLength: 3 }),
			form: fc.constantFrom<KeySpec["form"]>("injected", "locator"),
		}),
		{ minLength: 1, maxLength: 9 },
	)
	.map((raw) => {
		const specs: KeySpec[] = [];
		raw.forEach((entry, index) => {
			const allowed = specs
				.map((spec, position) => ({ spec, position }))
				.filter(({ spec }) =>
					entry.lifetime === "singleton"
						? spec.lifetime === "singleton"
						: entry.lifetime === "transient"
							? spec.lifetime !== "scoped"
							: true,
				)
				.map(({ position }) => position);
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

function buildContainer(
	specs: readonly KeySpec[],
	clock: { tick: number },
): DynamicContainer {
	let builder = new ContainerBuilder() as unknown as DynamicBuilder;
	for (const spec of specs) {
		const life = spec.lifetime[0].toUpperCase() + spec.lifetime.slice(1);
		const method =
			spec.count > 1 ? `add${life}Factory` : `register${life}Factory`;
		const depKeys = spec.deps.map((dep) => specs[dep].key);
		for (let registration = 0; registration < spec.count; registration++) {
			if (spec.form === "injected") {
				const factory: DynamicFactory = (...received) =>
					new Value(spec, registration, received, clock);
				builder = builder[method](spec.key, depKeys, factory) as DynamicBuilder;
			} else {
				const factory: DynamicFactory = (container) => {
					const resolver = container as DynamicContainer;
					const received = spec.deps.map((dep) =>
						specs[dep].count > 1
							? resolver.getAll(specs[dep].key)
							: resolver.get(specs[dep].key),
					);
					return new Value(spec, registration, received, clock);
				};
				builder = builder[method](
					spec.key,
					factory,
					...depKeys,
				) as DynamicBuilder;
			}
		}
	}
	return (builder.build as unknown as () => DynamicContainer)();
}

interface ContainerModel {
	readonly real: DynamicContainer;
	readonly parent: number | undefined;
	disposed: boolean;
	/** The scoped values of this container, by key, one per registration. */
	readonly scoped: Map<string, Value[]>;
}

interface Model {
	readonly specs: readonly KeySpec[];
	readonly containers: ContainerModel[];
	readonly singletons: Map<string, Value[]>;
	/** Every value seen so far, with the cleanups that the model expects. */
	readonly expected: Map<Value, number>;
	/** The container that owns each singleton and scoped value. */
	readonly owner: Map<Value, number>;
}

const rootDisposed = (model: Model) => model.containers[0].disposed;

function isDisposedError(error: unknown): boolean {
	const code = (error as { code?: string } | undefined)?.code;
	const causeCode = (error as { cause?: { code?: string } } | undefined)?.cause
		?.code;
	return code === "CONTAINER_DISPOSED" || causeCode === "CONTAINER_DISPOSED";
}

/** Checks a returned value or group against the model, and records new values. */
function checkResolved(
	model: Model,
	containerIndex: number,
	spec: KeySpec,
	result: unknown,
	seenBefore: ReadonlySet<Value>,
): void {
	const values = spec.count > 1 ? (result as Value[]) : [result as Value];
	expect(values.map((value) => value.registration)).toEqual(
		Array.from({ length: spec.count }, (_, index) => index),
	);
	for (const value of values) {
		checkValue(model, containerIndex, spec, value, seenBefore);
	}
}

function checkValue(
	model: Model,
	containerIndex: number,
	spec: KeySpec,
	value: Value,
	seenBefore: ReadonlySet<Value>,
): void {
	expect(value.spec).toBe(spec);
	const isNew = !seenBefore.has(value) && !model.expected.has(value);
	if (spec.lifetime === "transient") {
		expect(isNew, `transient ${spec.key} must be new`).toBe(true);
	} else {
		const slots =
			spec.lifetime === "singleton"
				? model.singletons
				: model.containers[containerIndex].scoped;
		const stored = slots.get(spec.key) ?? [];
		const known = stored[value.registration];
		if (known === undefined) {
			expect(isNew, `${spec.lifetime} ${spec.key} must be new`).toBe(true);
			stored[value.registration] = value;
			slots.set(spec.key, stored);
			model.owner.set(
				value,
				spec.lifetime === "singleton" ? 0 : containerIndex,
			);
		} else {
			expect(value, `${spec.lifetime} ${spec.key} must be cached`).toBe(known);
		}
	}
	if (!isNew) {
		return;
	}
	model.expected.set(value, 0);
	// A singleton receives its dependencies from the root.
	const depContainer = spec.lifetime === "singleton" ? 0 : containerIndex;
	let offset = 0;
	for (const dep of spec.deps) {
		const depSpec = model.specs[dep];
		const received = value.deps.slice(offset, offset + depSpec.count);
		offset += depSpec.count;
		checkResolved(
			model,
			depContainer,
			depSpec,
			received.length === 1 && depSpec.count === 1 ? received[0] : received,
			seenBefore,
		);
	}
	expect(offset).toBe(value.deps.length);
}

function checkCleanups(model: Model): void {
	for (const [value, count] of model.expected) {
		expect(value.cleanups, `cleanups of ${value.spec.key}`).toBe(count);
	}
}

function checkOrder(cleaned: readonly Value[]): void {
	const set = new Set(cleaned);
	for (const consumer of cleaned) {
		for (const dep of consumer.deps) {
			if (set.has(dep)) {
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
	checkOrder(cleaned);
}

class Resolve implements fc.AsyncCommand<Model, Model> {
	constructor(
		readonly containerPick: number,
		readonly keyPick: number,
	) {}
	check = () => true;
	async run(model: Model): Promise<void> {
		const index = this.containerPick % model.containers.length;
		const container = model.containers[index];
		const spec = model.specs[this.keyPick % model.specs.length];
		const seenBefore = new Set(model.expected.keys());
		const resolve = () =>
			spec.count > 1
				? container.real.getAll(spec.key)
				: container.real.get(spec.key);
		if (container.disposed || rootDisposed(model)) {
			expect(() => resolve()).toThrow();
			try {
				resolve();
			} catch (error) {
				expect(isDisposedError(error)).toBe(true);
			}
			return;
		}
		checkResolved(model, index, spec, resolve(), seenBefore);
		checkCleanups(model);
	}
	toString = () => `resolve(${this.containerPick}, ${this.keyPick})`;
}

class StartScope implements fc.AsyncCommand<Model, Model> {
	constructor(readonly parentPick: number) {}
	check = (model: Readonly<Model>) => model.containers.length < 6;
	async run(model: Model): Promise<void> {
		const parent = this.parentPick % model.containers.length;
		const parentModel = model.containers[parent];
		if (parentModel.disposed || rootDisposed(model)) {
			let error: unknown;
			try {
				parentModel.real.startScope();
			} catch (caught) {
				error = caught;
			}
			expect(isDisposedError(error)).toBe(true);
			return;
		}
		model.containers.push({
			real: parentModel.real.startScope(),
			parent,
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
	) {}
	check = () => true;
	async run(model: Model): Promise<void> {
		await disposeContainer(
			model,
			this.containerPick % model.containers.length,
			this.mode,
		);
	}
	toString = () => `dispose(${this.containerPick}, ${this.mode})`;
}

const resolveArbitrary = fc
	.tuple(fc.nat(), fc.nat())
	.map(([container, key]) => new Resolve(container, key));
const startScopeArbitrary = fc.nat().map((parent) => new StartScope(parent));
const disposeArbitrary = fc
	.tuple(fc.nat(), fc.constantFrom<"sync" | "async">("sync", "async"))
	.map(([container, mode]) => new Dispose(container, mode));

/** Resolutions are the most frequent step, disposals the rarest. */
const commandArbitraries = [
	resolveArbitrary,
	resolveArbitrary,
	resolveArbitrary,
	resolveArbitrary,
	startScopeArbitrary,
	startScopeArbitrary,
	disposeArbitrary,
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
				fc.constantFrom<"sync" | "async">("sync", "async"),
				async (specs, commands, finalMode) => {
					const clock = { tick: 0 };
					const model: Model = {
						specs,
						containers: [
							{
								real: buildContainer(specs, clock),
								parent: undefined,
								disposed: false,
								scoped: new Map(),
							},
						],
						singletons: new Map(),
						expected: new Map(),
						owner: new Map(),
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
