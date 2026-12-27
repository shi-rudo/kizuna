import type { DiagnosticsReporter } from "../diagnostics.js";
import {
	createDisposalLayers,
	createDisposalPlan,
	createDisposalSequence,
	type DependencyRef,
	type DisposalOwner,
	type DisposalPlan,
} from "./disposal-order.js";
import type { HeldValues, Loans } from "./held-values.js";
import type { ServiceWrapper } from "./service-wrapper.js";

/** Runs one level of a creation with the values that it resolves. */
type CollectStep = (level: Level) => void;

/** What one running creation, or one resolution step inside it, resolved so far. */
interface Level {
	/** The resolved keys, and the owners of an aliased value and of transient values. */
	readonly keys: Set<DependencyRef>;
	/** Each value with the held values of the container that resolved it. */
	readonly values: Map<unknown, HeldValues>;
	/** The service that is created; none for a step. */
	readonly owner?: ServiceWrapper;
	/** True for a transient creation, which passes its keys on. */
	readonly carries?: boolean;
	/** The values that the creation gave to scopes. */
	loans?: Loans;
}

/**
 * The registrations of one built container, with the service wrappers of its
 * root. A root and all of its scopes share the catalog. It copies the
 * collections of the builder, and these collections do not change while the
 * root lives. The disposal plan and the creations that run do change.
 *
 * The disposal plan depends on the keys, the declared dependencies, and the
 * keys that the creation of a value resolved. The catalog computes it on first
 * use and again only after a creation resolved a new key. It covers every
 * registration, also one that a scope never created: an edge through it still
 * orders the services around it (ADR-011).
 *
 * @internal
 */
export class ServiceCatalog {
	private readonly singleMap: Map<string, ServiceWrapper>;
	private readonly groupMap: Map<string, readonly ServiceWrapper[]>;
	private readonly registrations: ServiceWrapper[];
	/** The root wrappers of keys with one registration. */
	readonly singles: ReadonlyMap<string, ServiceWrapper>;
	/** The root wrappers of keys with multiple registrations. */
	readonly groups: ReadonlyMap<string, readonly ServiceWrapper[]>;
	/** All root wrappers in registration order. A disposal plan names them by index. */
	readonly order: readonly ServiceWrapper[];
	/** The keys with multiple registrations whose services are all singletons. */
	readonly singletonKeys: ReadonlySet<string>;
	/** The registrations of the declared scope values. */
	readonly scopeValues: readonly ServiceWrapper[];
	private indices: ReadonlyMap<object, number> | undefined;
	private plan: DisposalPlan | undefined;
	/** The plans of scopes whose own lookups the shared plan dropped, by those lookups. */
	private scopePlans: Map<string, DisposalPlan> | undefined;
	private releasePending = false;
	/**
	 * Each running creation and each resolution step inside it, the innermost
	 * last. The root, its scopes, and its singleton resolver share it, so a
	 * lookup on any of them counts for the value that is created. A step passes
	 * its keys on only when it succeeds.
	 */
	readonly creating: Level[] = [];
	/**
	 * The keys that running creations resolved themselves, with a lookup of
	 * their own and not to inject a declared key. A creation reads its part
	 * when it succeeds and drops it in any case. A creation inside drops its
	 * own part first, so the part of each creation holds only its own keys.
	 */
	private readonly undeclared: string[] = [];
	/**
	 * Above 0 while a declared key is injected. A transient outside a cached
	 * creation reports only the lookups that it makes at 0.
	 */
	injecting = 0;
	/**
	 * The keys that each registration already checked, by its observed
	 * dependencies: its declared keys and its reported keys. A later creation
	 * notes only the keys that are not in it, so after the first creations it
	 * does no work.
	 */
	private checked: WeakMap<object, Set<string>> | undefined;

	/** The checked keys of the registration with `observed`. */
	private checkedFor(observed: object): Set<string> {
		this.checked ??= new WeakMap();
		let checked = this.checked.get(observed);
		if (!checked) {
			checked = new Set();
			this.checked.set(observed, checked);
		}
		return checked;
	}
	private readonly reportUndeclared: DiagnosticsReporter["undeclaredDependency"];
	// The observed dependencies and the new lookups of a transient creation
	// outside any cached creation. A cached creation records the lookups of a
	// transient inside it as its own.
	transientObserved: Set<DependencyRef> | undefined;
	private transientLookups: string[] | undefined;
	/** The checked keys of that transient registration, while a listener receives them. */
	private transientChecked: Set<string> | undefined;
	private released = false;

	constructor(
		registrations: ReadonlyMap<string, ServiceWrapper>,
		multiRegistrations: ReadonlyMap<string, readonly ServiceWrapper[]>,
		registrationOrder: readonly ServiceWrapper[],
		diagnostics: DiagnosticsReporter,
	) {
		this.reportUndeclared = diagnostics.undeclaredDependency;
		this.singleMap = new Map(registrations);
		this.groupMap = new Map(
			[...multiRegistrations].map(([key, services]) => [key, [...services]]),
		);
		this.registrations = [...registrationOrder];
		this.singles = this.singleMap;
		this.groups = this.groupMap;
		this.order = this.registrations;
		this.scopeValues = registrationOrder.filter((service) =>
			service.isScopeValue(),
		);
		this.singletonKeys = new Set(
			[...this.groupMap]
				.filter(([, services]) =>
					services.every((service) => service.getLifetime() === "singleton"),
				)
				.map(([key]) => key),
		);
	}

	/**
	 * The index of the registration that `observed` identifies. Every service of
	 * a container comes from its catalog, so there is one until the release.
	 */
	indexOf(observed: object): number {
		this.indices ??= new Map(
			this.registrations.map((service, position) => [
				service.observed,
				position,
			]),
		);
		return this.indices.get(observed) as number;
	}

	/** The async disposal plan over all registrations. */
	disposalPlan(preferred?: readonly [number, DependencyRef][]): DisposalPlan {
		// A creation can start the disposal, for example from its factory. Its
		// lookups so far order the cleanup of its late value. They count for
		// this plan only: the creation can still fail, and a failed creation
		// keeps no edge. A plan with preferred lookups is built for one scope.
		// After the release, only the kept plan remains.
		const added = this.addRunningLookups();
		if (added.length === 0) {
			if (!(preferred && this.registrations.length)) {
				this.plan ??= createDisposalPlan(this.registrations);
				return this.plan;
			}
			// Scopes with the same lookups share their plan until a new key.
			const key = JSON.stringify(preferred);
			this.scopePlans ??= new Map();
			let plan = this.scopePlans.get(key);
			if (!plan) {
				// A few lookup sets cover the usual scopes; more start over.
				if (this.scopePlans.size >= 16) {
					this.scopePlans.clear();
				}
				plan = createDisposalPlan(this.registrations, preferred);
				this.scopePlans.set(key, plan);
			}
			return plan;
		}
		try {
			return createDisposalPlan(this.registrations, preferred);
		} finally {
			for (const [observed, key] of added) {
				observed.delete(key);
			}
		}
	}

	/**
	 * Adds the new lookups of running creations and returns what it added. A
	 * running step has no owner: its key and its lookups so far count for the
	 * next creation below it. A running transient creation keeps its keys and
	 * passes them on as well, as it does when it succeeds.
	 */
	private addRunningLookups(): [Set<DependencyRef>, DependencyRef][] {
		const added: [Set<DependencyRef>, DependencyRef][] = [];
		let above: DependencyRef[] = [];
		for (let level = this.creating.length - 1; level >= 0; level--) {
			above.push(...this.creating[level].keys);
			const observed = this.creating[level].owner?.observed;
			if (observed) {
				for (const key of above) {
					if (!observed.has(key)) {
						observed.add(key);
						added.push([observed, key]);
					}
				}
				if (!this.creating[level].carries) {
					above = [];
				}
			}
		}
		return added;
	}

	/**
	 * The keys that the running creation of `service` resolved so far, also
	 * through the steps and transient values above it; none when no creation
	 * with it runs.
	 */
	runningLookups(service: ServiceWrapper): DependencyRef[] {
		let above: DependencyRef[] = [];
		for (let level = this.creating.length - 1; level >= 0; level--) {
			above.push(...this.creating[level].keys);
			const { owner, carries } = this.creating[level];
			if (owner === service) {
				return above;
			}
			if (owner && !carries) {
				above = [];
			}
		}
		return [];
	}

	/** The sync disposal order of the services that `owner` holds at `indices`. */
	disposalSequence(
		indices: Iterable<number>,
		owner: DisposalOwner<ServiceWrapper>,
		plan: DisposalPlan,
	): readonly number[] {
		return createDisposalSequence(
			indices,
			createDisposalLayers(plan),
			(index) => owner.ownedAt(index)?.created ?? 0,
		);
	}

	/**
	 * Runs a creation. When it succeeds, the keys that it resolved become
	 * dependencies in `observed`. A plan that is built while it runs uses its
	 * lookups so far, but only for that plan. A new key drops the computed
	 * plan. After the release, the plan stays as it is.
	 *
	 * A transient creation is transparent: its keys and values also count for
	 * the creation around it. A direct edge keeps the order of that creation
	 * when the plan drops an edge of the transient that closes a cycle.
	 */
	track(
		service: ServiceWrapper,
		create: CollectStep,
		transparent = false,
	): void {
		const observed = service.observed;
		const start = this.undeclared.length;
		let lookups: string[] | undefined;
		try {
			const level = this.collect(create, service, transparent);
			if (this.undeclared.length !== start) {
				lookups = this.undeclared.slice(start);
			}
			for (const key of level.keys) {
				this.record(observed, key);
			}
			if (transparent) {
				this.passOn(level);
			}
			service.lookups = level.keys;
		} finally {
			if (this.undeclared.length !== start) {
				this.undeclared.length = start;
			}
			if (this.releasePending && this.creating.length === 0) {
				this.finishRelease();
			}
		}
		// Only now: a listener can dispose the root, which needs every key.
		this.reportLookups(service, lookups);
	}

	/** Reports each undeclared key once per registration. */
	private reportLookups(
		service: ServiceWrapper,
		lookups: readonly string[] | undefined,
	): void {
		if (!lookups) {
			return;
		}
		const checked = this.checkedFor(service.observed);
		for (const key of lookups) {
			if (!checked.has(key)) {
				checked.add(key);
				if (!service.getDependencies().includes(key)) {
					this.reportUndeclared?.(service, key);
				}
			}
		}
	}

	/** Adds `key` to `observed`. A new key drops the computed plan. */
	private record(observed: Set<DependencyRef>, key: DependencyRef): void {
		if (!observed.has(key)) {
			observed.add(key);
			this.plan = this.scopePlans = undefined;
		}
	}

	// Runs the creation of a transient value. When it succeeds, the keys that
	// it resolves become dependencies in `observed`, so a consumer that looks
	// the value up later is disposed before them. Inside a cached creation, the
	// keys also count for that creation. Once the root released its
	// registrations, a creation records nothing.
	trackTransient(service: ServiceWrapper, create: () => void): void {
		const observed = service.observed;
		if (this.creating.length > 0) {
			this.track(service, create, true);
			return;
		}
		const outerObserved = this.transientObserved;
		const outerLookups = this.transientLookups;
		const start = this.undeclared.length;
		const injecting = this.injecting;
		const outerChecked = this.transientChecked;
		let reported: string[] | undefined;
		try {
			this.transientObserved = observed;
			this.transientLookups = undefined;
			this.injecting = 0;
			// This call can overflow the call stack, so it runs inside `try`.
			this.transientChecked =
				this.reportUndeclared && this.checkedFor(observed);
			create();
			// The creation changed the field through the lookups that it made.
			const lookups = this.transientLookups as string[] | undefined;
			if (lookups && !this.released) {
				for (const key of lookups) {
					this.record(observed, key);
				}
			}
			if (this.undeclared.length !== start) {
				reported = this.undeclared.slice(start);
			}
		} finally {
			this.transientObserved = outerObserved;
			this.transientLookups = outerLookups;
			this.transientChecked = outerChecked;
			this.injecting = injecting;
			if (this.undeclared.length !== start) {
				this.undeclared.length = start;
			}
		}
		this.reportLookups(service, reported);
	}

	noteTransientLookup(key: string): void {
		if (!(this.transientObserved as Set<DependencyRef>).has(key)) {
			this.transientLookups ??= [];
			this.transientLookups.push(key);
		}
		if (this.injecting === 0 && this.transientChecked?.has(key) === false) {
			this.undeclared.push(key);
		}
	}

	/**
	 * Runs one resolution step of a creation. When it succeeds, its key and the
	 * keys that it resolved count for the creation around it. A failed step
	 * adds no key: a factory can catch its error. The owned values that the step
	 * resolved count in both cases. A transient creation inside the step passes its keys on to
	 * the step; other lookups during the step, for example while a transient
	 * with declared dependencies is constructed, reach the step directly.
	 */
	observe<T>(key: string, resolve: () => T): T {
		let value: T | undefined;
		const level = this.collect((inner) => {
			// A plan built while the step runs sees its key.
			inner.keys.add(key);
			value = resolve();
		});
		const { owner } = this.passOn(level);
		// A declared key of the creation is injected here too; the report skips it.
		if (
			this.reportUndeclared &&
			owner &&
			!this.checkedFor(owner.observed).has(key)
		) {
			this.undeclared.push(key);
		}
		return value as T;
	}

	/** Adds the keys of `level` to the level around it, and returns that. */
	private passOn(level: Level): Level {
		const outer = this.creating.at(-1) as Level;
		for (const key of level.keys) {
			outer.keys.add(key);
		}
		return outer;
	}

	/**
	 * Records a value that a singleton or scoped registration owns and that the
	 * running creation resolved. A creation that returns it is an alias.
	 */
	resolvedValue(value: unknown, held: HeldValues): void {
		if (!held.isLoan(value, this.runningCreation()?.loans)) {
			this.note(value, held);
		}
	}

	/**
	 * Notes that `held` has `value`. A scope can have a value that it does not
	 * own and never releases. If a running creation knows the container that
	 * owns the value, that container counts instead.
	 */
	private note(value: unknown, held: HeldValues): void {
		const owner = held.owns(value)
			? held
			: this.creating
					.findLast(({ values }) => values.get(value)?.owns(value))
					?.values.get(value);
		(this.creating.at(-1) as Level).values.set(value, owner ?? held);
	}

	/**
	 * The innermost creation of a cached value. A transient belongs to the
	 * creation around it.
	 */
	runningCreation(): Level | undefined {
		return this.creating.findLast(({ owner, carries }) => owner && !carries);
	}

	/**
	 * Orders the cleanup of the registration `consumer` before that of `owner`,
	 * which owns a value that the consumer uses or returns. `keys` are the
	 * lookups of the creation that got the value. A Promise can settle long
	 * after its creation, also after the plan is final. The key of the owner is
	 * not enough: its other registrations are no owners.
	 */
	orderBefore(
		consumer: Set<DependencyRef>,
		keys: Set<DependencyRef> | undefined,
		owner: object,
	): void {
		if (this.registrations.length) {
			const index = this.indexOf(owner);
			keys?.add(index);
			this.record(consumer, index);
		}
	}

	/**
	 * Orders the services that use a transient value before the service that
	 * holds the same object. The factory can return it without a lookup of the
	 * owner. An owner that receives the object later gets no edge.
	 */
	transientValue(
		service: ServiceWrapper,
		value: unknown,
		held: HeldValues,
	): void {
		const owner = held.ownerOf(value);
		if (owner) {
			this.orderBefore(service.observed, this.creating.at(-1)?.keys, owner);
		}
	}

	/**
	 * Runs `run` on its own level of the stack and returns the keys and the
	 * values that it resolved. `owner` is the service whose creation the level
	 * belongs to.
	 */
	private collect(
		run: CollectStep,
		owner?: ServiceWrapper,
		carries?: boolean,
	): Level {
		const level: Level = {
			keys: new Set(),
			values: new Map(),
			owner,
			carries,
		};
		this.creating.push(level);
		try {
			run(level);
		} finally {
			this.creating.pop();
			// Also after a failure: a factory can catch the error and still use
			// a value from the failed step, and the value keeps its owner.
			if (!owner || carries) {
				for (const [value, held] of level.values) {
					this.note(value, held);
				}
			}
		}
		return level;
	}

	/**
	 * Drops the registrations once the root is disposed. A scope that outlives
	 * the root cannot resolve services anymore, but it still disposes the
	 * services that it created by the disposal plan. The plan therefore must
	 * exist before the registrations go; the order data derives from it.
	 */
	release(): void {
		this.released = true;
		this.singleMap.clear();
		this.groupMap.clear();
		// A factory can close the root before it returns a value to its
		// scope. Wait for the creation stack to unwind so successful lookups
		// order that value's cleanup and failed creations leave no edges.
		if (this.creating.length > 0) {
			this.releasePending = true;
		} else {
			this.finishRelease();
		}
	}

	private finishRelease(): void {
		this.plan ??= createDisposalPlan(this.registrations);
		this.registrations.length = 0;
		this.indices = undefined;
		this.releasePending = false;
	}
}
