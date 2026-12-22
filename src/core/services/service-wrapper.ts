import type {
	CreateInstance,
	DisposalMode,
	InstanceSource,
	ServiceLifecycle,
	ServiceLifetime,
	ServiceValueOwnership,
} from "../contracts.js";
import type { DiagnosticsReporter } from "../diagnostics.js";
import { ContainerDisposedError, type DisposalOperation } from "../errors.js";
import { observeDiscardedPromise } from "./promise-value.js";

/**
 * Resolves one declared constructor dependency. A key with multiple
 * registrations resolves to all of its services.
 * @internal
 */
export const resolveDependency: unique symbol = Symbol(
	"kizuna.resolveDependency",
);

/**
 * Reports that the lifecycle of a service created a value during a resolution.
 * @internal
 */
export const reportValueCreated: unique symbol = Symbol(
	"kizuna.reportValueCreated",
);

/**
 * Runs the creation of a cached value and records each key that the creation
 * resolves in the observed dependencies of its service.
 * @internal
 */
export const trackCreation: unique symbol = Symbol("kizuna.trackCreation");

/**
 * Marks a value that the container holds without owning it, such as a
 * borrowed singleton.
 * @internal
 */
export const holdValue: unique symbol = Symbol("kizuna.holdValue");

/** Records the lookups of a transient creation. @internal */
export const trackTransient: unique symbol = Symbol("kizuna.trackTransient");

/** The container that resolves a service: its dependencies and its creations. */
interface ServiceResolver {
	[resolveDependency](key: string): unknown;
	[reportValueCreated](service: ServiceWrapper, value: unknown): void;
	[trackCreation](service: ServiceWrapper, create: CreateInstance): void;
	[holdValue](value: unknown): void;
	[trackTransient](service: ServiceWrapper, create: () => void): void;
}

/** Counts finished creations of cached values, so a later value has a higher number. */
let creations = 0;

/**
 * Wraps a service with its scope, dependencies, and lifecycle management.
 *
 * The wrapper is the instance source of its lifecycle. A resolution passes
 * the wrapper and the resolving container, so a cache hit allocates nothing.
 */
export class ServiceWrapper implements InstanceSource<ServiceResolver> {
	private readonly _name: string;
	private _lifecycle: ServiceLifecycle | null;
	private _dependencies: readonly string[];
	private readonly _injects: boolean;
	readonly receivesContainer: boolean;
	private readonly _lifetime: ServiceLifetime;
	private readonly _valueOwnership: ServiceValueOwnership;
	/**
	 * The keys that the creation of a value resolved, also through transient
	 * services. The wrappers of scopes share the set of the root wrapper, so
	 * the disposal plan holds the lookups of all values of a registration.
	 */
	readonly observed: Set<string>;
	/**
	 * The number of the creation that finished last, or 0 before the first.
	 * In one disposal layer, the higher number is disposed first.
	 */
	created = 0;
	/** The keys that the creation of the cached value resolved. */
	lookups: ReadonlySet<string> | undefined;
	/** Shared by all scopes that use the same cached group member. */
	groupDelivery: InstanceSource<ServiceResolver>["groupDelivery"];

	constructor(
		name: string,
		lifecycle: ServiceLifecycle,
		dependencies: string[],
		injects = false,
		// The declared keys are known edges, so their lookups drop no plan.
		observed = new Set<string>(dependencies),
	) {
		this.observed = observed;
		this._name = name;
		this._lifecycle = lifecycle;
		this._dependencies = Object.freeze([...dependencies]); // Immutable copy
		this._injects = injects;
		this.receivesContainer = !injects;
		this._lifetime = lifecycle.lifetime;
		this._valueOwnership = lifecycle.valueOwnership;
	}

	/**
	 * Resolves the service instance with its dependencies.
	 * @param container The container or scope that resolves dependencies and
	 * receives each created value
	 * @returns The resolved service instance
	 */
	resolve(container: ServiceResolver): any {
		if (!this._lifecycle) {
			throw new ContainerDisposedError(
				`Cannot resolve disposed service '${this._name}'`,
			);
		}

		return this._lifecycle.getInstance(this, container);
	}

	/**
	 * Runs the creation of a cached value and records when it finishes.
	 */
	hold(container: ServiceResolver, value: unknown): void {
		container[holdValue](value);
	}

	creating(container: ServiceResolver, create: CreateInstance): void {
		container[trackCreation](this, create);
		this.created = ++creations;
		// A retry after rejection creates a different Promise.
		this.groupDelivery = undefined;
	}

	creatingTransient(container: ServiceResolver, create: () => void): void {
		container[trackTransient](this, create);
	}

	/**
	 * Returns the container for a factory that resolves its own dependencies,
	 * or the resolved dependencies for a constructor or a factory that receives
	 * them.
	 */
	factoryArguments(container: ServiceResolver): readonly unknown[] {
		if (!this._injects) {
			return [container];
		}
		const values: unknown[] = [];
		try {
			for (const dependency of this._dependencies) {
				values.push(container[resolveDependency](dependency));
			}
		} catch (error) {
			// The factory never receives these values, so no code can handle a
			// rejection of theirs. An array holds the services of one key.
			values.flat().forEach(observeDiscardedPromise);
			throw error;
		}
		return values;
	}

	/** Reports a value that the lifecycle created to the resolving container. */
	valueCreated(container: ServiceResolver, value: unknown): void {
		container[reportValueCreated](this, value);
	}

	/**
	 * Gets the service name.
	 * @returns The service name
	 */
	getName(): string {
		return this._name;
	}

	/**
	 * Gets the service dependencies.
	 * @returns Array of dependency names (readonly)
	 */
	getDependencies(): readonly string[] {
		return this._dependencies;
	}

	/**
	 * Returns the wrapper that a scope uses for this service. A lifecycle that
	 * all scopes share, a singleton or a borrowed singleton, keeps this wrapper:
	 * the root owns it. Every other lifecycle gets a new wrapper that the scope
	 * owns.
	 * @returns This wrapper, or a new ServiceWrapper instance for the scope
	 * @throws {ContainerDisposedError} If the container of this wrapper is disposed
	 */
	createScope(): ServiceWrapper {
		if (!this._lifecycle) {
			throw new ContainerDisposedError();
		}

		const lifecycle = this._lifecycle.createScope();
		return lifecycle === this._lifecycle
			? this
			: new ServiceWrapper(
					this._name,
					lifecycle,
					[...this._dependencies],
					this._injects,
					this.observed,
				);
	}

	/**
	 * Stops new resolutions of the lifecycle before the container starts its
	 * cleanup. A cleanup failure that no caller waits for goes to `diagnostics`.
	 */
	close(mode: DisposalMode, diagnostics: DiagnosticsReporter): void {
		if (this._lifecycle) {
			const operation: DisposalOperation =
				mode === "async" ? "disposeAsync" : "dispose";
			this._lifecycle.close(
				mode,
				diagnostics.unawaitedFailureSink(this, operation),
			);
		}
	}

	/**
	 * Disposes the resolver and its lifecycle.
	 */
	dispose(): void {
		if (this._lifecycle) {
			const lifecycle = this._lifecycle;
			this._lifecycle = null;
			lifecycle.dispose();
		}
	}

	/**
	 * Asynchronously disposes the resolver and awaits its lifecycle's async dispose.
	 */
	async disposeAsync(): Promise<void> {
		if (this._lifecycle) {
			const lifecycle = this._lifecycle;
			this._lifecycle = null;
			await lifecycle.disposeAsync();
		}
	}

	/** True while the cleanup of the lifecycle has work to wait for. */
	needsCleanup(): boolean {
		return this._lifecycle?.needsCleanup === true;
	}

	/**
	 * Checks if the resolver has been disposed.
	 * @returns true if disposed, false otherwise
	 */
	isDisposed(): boolean {
		return this._lifecycle === null;
	}

	/**
	 * Gets the declared lifetime of the lifecycle manager.
	 * @returns The lifetime classification
	 */
	getLifetime(): ServiceLifetime {
		return this._lifetime;
	}

	/** Returns true only when this wrapper owns one local singleton value. */
	ownsSingletonValue(): boolean {
		return this._lifetime === "singleton" && this._valueOwnership === "owned";
	}
}
