import type { DisposalMode } from "../contracts.js";
import type { DiagnosticsReporter } from "../diagnostics.js";
import { ContainerDisposedError } from "../errors.js";
import {
	createDisposalSubplan,
	createGroupIndex,
	type DependencyRef,
	type DisposalOwner,
	type DisposalPlan,
} from "./disposal-order.js";
import { HeldValues } from "./held-values.js";
import type { ServiceCatalog } from "./service-catalog.js";
import type { ServiceWrapper } from "./service-wrapper.js";

/** The value of a scope for each declared key. */
export type ScopeValues = ReadonlyMap<string, unknown>;

const emptyPlan: DisposalPlan = { groups: [], rootGroups: [] };

/** Orders lookups by the registration index of their consumer; a stable sort. */
const byConsumer = (
	left: [number, DependencyRef],
	right: [number, DependencyRef],
): number => left[0] - right[0];

/**
 * Which service a container uses for each registration, and which services it
 * closes and disposes. A scope uses the service of the root for a singleton
 * and never closes or disposes it.
 *
 * @internal
 */
export interface ServiceOwnership extends DisposalOwner<ServiceWrapper> {
	/** The services of keys with one registration that the container has. */
	readonly services: ReadonlyMap<string, ServiceWrapper>;
	/** The services of keys with multiple registrations that the container has. */
	readonly groups: ReadonlyMap<string, readonly ServiceWrapper[]>;
	/**
	 * Returns the service for a key that `services` does not hold, or undefined
	 * when the key has no single registration.
	 */
	obtainSingle(key: string): ServiceWrapper | undefined;
	/**
	 * Returns the services for a key that `groups` does not hold, or undefined
	 * when the key has no multi-registration.
	 */
	obtainGroup(key: string): readonly ServiceWrapper[] | undefined;
	/** Stops new resolutions of the owned services before cleanup starts. */
	close(mode: DisposalMode, diagnostics: DiagnosticsReporter): void;
	/** The registration indices of the owned services in sync disposal order. */
	disposalSequence(): readonly number[];
	/** The plan for async disposal of the owned services. */
	disposalPlan(): DisposalPlan;
	/** Creates the ownership of a new scope with its checked scope values. */
	forNewScope(values?: ScopeValues): ServiceOwnership;
	/** Drops the services after disposal. */
	release(): void;
	/** The state of the root. A scope stops resolving once the root closes. */
	readonly root: RootState;
	/** The values that the services of the container hold. */
	readonly held: HeldValues;
}

/** Whether the root still lets its scopes create and resolve services. */
interface RootState {
	readonly isClosed: boolean;
	/** The values that the root holds. Its scopes see them too. */
	readonly held: HeldValues;
}

/**
 * The lookups of the cached values that a container created, also of one whose
 * creation still runs, when the shared plan dropped one of them: another scope
 * looked up in the opposite direction first. The plan of this container then
 * adds its own lookups right after the declared edges, in registration order
 * like the rest of the plan. On a root, two singletons can also
 * look up in opposite directions, when one is created again after a rejection.
 */
function ownLookups(
	catalog: ServiceCatalog,
	services: Iterable<[number, ServiceWrapper]>,
): [number, DependencyRef][] | undefined {
	const dropped = catalog.disposalPlan().dropped;
	if (!dropped) {
		return undefined;
	}
	const lookups: [number, DependencyRef][] = [];
	let conflicts = false;
	for (const [index, service] of services) {
		if (service.getLifetime() === "transient") {
			continue;
		}
		for (const key of service.lookups ?? catalog.runningLookups(service)) {
			lookups.push([index, key]);
			conflicts ||= dropped.has(`${index}>${key}`);
		}
	}
	return conflicts ? lookups.sort(byConsumer) : undefined;
}

/**
 * The root uses and owns the wrapper of every registration from the start. It
 * also disposes a singleton that only a scope resolved.
 *
 * @internal
 */
export class RootOwnership implements ServiceOwnership, RootState {
	readonly services: ReadonlyMap<string, ServiceWrapper>;
	readonly groups: ReadonlyMap<string, readonly ServiceWrapper[]>;
	/** True once the root starts its disposal. Its scopes then stop resolving. */
	isClosed = false;
	readonly root: RootState = this;
	readonly held = new HeldValues();

	constructor(private readonly catalog: ServiceCatalog) {
		this.services = catalog.singles;
		this.groups = catalog.groups;
	}

	/** The root holds every registration, so a key it does not hold has none. */
	obtainSingle(): undefined {}

	/** The root holds every registration, so a key it does not hold has none. */
	obtainGroup(): undefined {}

	ownedAt(index: number): ServiceWrapper | undefined {
		return this.catalog.order[index];
	}

	close(mode: DisposalMode, diagnostics: DiagnosticsReporter): void {
		this.isClosed = true;
		for (const service of this.catalog.order) {
			service.close(mode, diagnostics);
		}
	}

	disposalSequence(): readonly number[] {
		return this.catalog.disposalSequence(
			this.catalog.order.keys(),
			this,
			this.disposalPlan(),
		);
	}

	disposalPlan(): DisposalPlan {
		return this.catalog.disposalPlan(
			ownLookups(this.catalog, this.catalog.order.entries()),
		);
	}

	forNewScope(values?: ScopeValues): ServiceOwnership {
		return new ScopeOwnership(this.catalog, this, values);
	}

	release(): void {
		this.catalog.release();
	}
}

/**
 * A scope owns only the services that it created, each from the root wrapper
 * on the first resolution of its key. Once the root starts its disposal, the
 * scope cannot create or resolve services anymore, but it can still dispose
 * them (ADR-006).
 *
 * @internal
 */
export class ScopeOwnership implements ServiceOwnership {
	private readonly ownServices = new Map<string, ServiceWrapper>();
	private readonly ownGroups = new Map<string, readonly ServiceWrapper[]>();
	/** The created services by registration index. */
	private readonly created = new Map<number, ServiceWrapper>();
	readonly services: ReadonlyMap<string, ServiceWrapper> = this.ownServices;
	readonly groups: ReadonlyMap<string, readonly ServiceWrapper[]> =
		this.ownGroups;
	readonly held: HeldValues;

	constructor(
		private readonly catalog: ServiceCatalog,
		readonly root: RootState,
		private values?: ScopeValues,
	) {
		this.held = new HeldValues(root.held);
		// Held from the start: a factory can reach a value without its key, for
		// example through another value, and the scope must not own it then.
		// It never awaits a value: that would hide a rejection, or start a query.
		for (const service of catalog.scopeValues) {
			this.held.hold(values?.get(service.getName()), service.observed);
		}
	}

	allowsLateCleanup(): boolean {
		return !this.root.isClosed;
	}

	obtainSingle(key: string): ServiceWrapper | undefined {
		this.ensureRootOpen();
		const root = this.catalog.singles.get(key);
		if (!root) {
			return undefined;
		}
		const service = this.serviceFor(root);
		this.ownServices.set(key, service);
		return service;
	}

	obtainGroup(key: string): readonly ServiceWrapper[] | undefined {
		this.ensureRootOpen();
		const roots = this.catalog.groups.get(key);
		if (!roots) {
			return undefined;
		}
		const group = roots.map((root) => this.serviceFor(root));
		this.ownGroups.set(key, group);
		return group;
	}

	ownedAt(index: number): ServiceWrapper | undefined {
		return this.created.get(index);
	}

	/**
	 * Closes the created services. Closing only marks a lifecycle as closed
	 * and runs no code of the service, so the order does not matter.
	 */
	close(mode: DisposalMode, diagnostics: DiagnosticsReporter): void {
		for (const service of this.created.values()) {
			service.close(mode, diagnostics);
		}
	}

	/** Orders only the created services, by the layers of the shared plan. */
	disposalSequence(): readonly number[] {
		return this.catalog.disposalSequence(
			this.created.keys(),
			this,
			this.fullPlan(),
		);
	}

	/**
	 * Reduces the shared plan to the created services, so an edge through a
	 * service that the scope did not create still orders the services around
	 * it, and the work follows what the scope created.
	 */
	disposalPlan(): DisposalPlan {
		if (this.created.size === 0) {
			return emptyPlan;
		}
		const plan = this.fullPlan();
		return createDisposalSubplan(
			plan,
			createGroupIndex(plan),
			this.created.keys(),
		);
	}

	forNewScope(values?: ScopeValues): ServiceOwnership {
		return new ScopeOwnership(this.catalog, this.root, values);
	}

	release(): void {
		this.ownServices.clear();
		this.ownGroups.clear();
		this.created.clear();
		this.values = undefined;
	}

	/** The plan over all registrations, with the order of the own lookups. */
	private fullPlan(): DisposalPlan {
		return this.catalog.disposalPlan(ownLookups(this.catalog, this.created));
	}

	private ensureRootOpen(): void {
		if (this.root.isClosed) {
			throw new ContainerDisposedError();
		}
	}

	/**
	 * Returns the service that the scope uses for a registration. A singleton
	 * stays the service of the root, which owns and disposes it. For every
	 * other registration the scope gets its own service and records it before
	 * the container resolves it, so a factory that disposes its own scope
	 * closes the service that it runs in.
	 */
	private serviceFor(root: ServiceWrapper): ServiceWrapper {
		const service = root.createScope(this.values?.get(root.getName()));
		if (service !== root) {
			this.created.set(this.catalog.indexOf(root.observed), service);
		}
		return service;
	}
}
