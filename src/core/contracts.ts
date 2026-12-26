import type { UnawaitedFailureSink } from "./services/async-dispose.js";
import type { HeldValues, Loans } from "./services/held-values.js";
import type { ServiceWrapper } from "./services/service-wrapper.js";

/** Lifetime classification of a service lifecycle. */
export type ServiceLifetime = "singleton" | "scoped" | "transient";

/** Describes whether a lifecycle owns, borrows, or does not track service values. */
export type ServiceValueOwnership = "owned" | "borrowed" | "untracked";

/** A restricted reference to one singleton that another container owns. */
export interface BorrowedSingletonReference {
	resolve(): unknown;
}

/** The disposal path that closes a container: `dispose()` or `disposeAsync()`. */
export type DisposalMode = "sync" | "async";

/** The modes in which `build()` validates the dependency graph. */
export const validationModes = ["eager", "deferred"] as const;

/** When `build()` validates the dependency graph. */
export type ValidationMode = (typeof validationModes)[number];

/** What the root container does when it resolves a scoped service. @internal */
export const rootScopedModes = ["reject", "allow"] as const;

/** What the root container does when it resolves a scoped service. */
export type RootScopedServices = (typeof rootScopedModes)[number];

/** What a creation resolved and lent so far. */
export interface Creation {
	/** Each value with the held values of the container that resolved it. */
	readonly values: ReadonlyMap<unknown, HeldValues>;
	/** The values that it gave to scopes. */
	readonly loans?: Loans;
}

/**
 * A creation can check its result against the values that it resolved, even
 * during shutdown, and against the values that its container holds. It reports
 * the registration that holds its value with `aliasOf`, also after the creation:
 * the consumers of the alias use the value, so they are cleaned before it.
 */
export type CreateInstance = (
	creation: Creation,
	held: HeldValues,
	aliasOf: (registration: object) => void,
) => void;

/**
 * Creates the factory arguments of one service and receives each value that
 * its lifecycle created. A lifecycle asks for the arguments only when it
 * creates a value, so a cached value does not resolve its dependencies again.
 * The lifecycle passes the resolver through unchanged, so a resolution needs
 * no request object.
 */
export interface InstanceSource<TResolver> {
	/** Identifies the registration, also across the scopes of a root. */
	readonly observed: object;
	/**
	 * Runs the creation of a cached value. The resolver records each key that
	 * `create` resolves as a dependency of this source (ADR-011).
	 */
	creating(resolver: TResolver, create: CreateInstance): void;
	/**
	 * True when the factory receives the container and can look keys up.
	 * Other forms receive their declared dependencies, which are edges already.
	 */
	readonly receivesContainer: boolean;
	/** Runs the creation of a transient value and records its lookups. */
	creatingTransient(resolver: TResolver, create: () => void): void;
	factoryArguments(resolver: TResolver): readonly unknown[];
	valueCreated(resolver: TResolver, value: unknown): void;
	/** Marks a value that the resolving container borrows. */
	hold(resolver: TResolver, value: unknown): void;
}

/** Internal runtime contract for service lifecycles. */
export interface ServiceLifecycle {
	readonly lifetime: ServiceLifetime;
	readonly valueOwnership: ServiceValueOwnership;
	/**
	 * True while the cleanup of the lifecycle has work to wait for: a value
	 * with a cleanup hook, a Promise value, a running creation, or a value
	 * that a factory returned after the close. A lifecycle without this field
	 * never has such work.
	 */
	readonly needsCleanup?: boolean;
	getInstance<T, TResolver>(
		source: InstanceSource<TResolver>,
		resolver: TResolver,
	): T;
	/** `value` is what the scope received for the key, for a declared scope value. */
	createScope(value?: unknown): ServiceLifecycle;
	/**
	 * Stops new resolutions before the owning container starts its cleanup.
	 * The mode tells a lifecycle how to clean up a value that a running factory
	 * still returns. `reportUnawaitedFailure` receives the failure of a cleanup
	 * that no caller waits for.
	 */
	close(mode: DisposalMode, reportUnawaitedFailure: UnawaitedFailureSink): void;
	dispose(): void;
	disposeAsync(): Promise<void>;
}

/** Internal lifecycle contract for registrations that receive a factory. */
export interface ConfigurableServiceLifecycle extends ServiceLifecycle {
	setFactory(factory: (...args: any) => any): void;
}

/** Internal contract for components that assemble a service wrapper. */
export interface ServiceBuilder {
	build(lifecycle: ConfigurableServiceLifecycle): ServiceWrapper;
}

/**
 * The part of an `AbortSignal` that a disposal uses. A standard
 * `AbortSignal` fits it. The type does not need the DOM or Node.js types.
 */
export interface DisposalSignal {
	readonly aborted: boolean;
	readonly reason?: unknown;
	addEventListener(
		type: "abort",
		listener: () => void,
		options?: { once?: boolean },
	): void;
	removeEventListener(type: "abort", listener: () => void): void;
}
