import type {
	ConfigurableServiceLifecycle,
	DisposalMode,
	InstanceSource,
} from "../contracts.js";
import type { UnawaitedFailureSink } from "../services/async-dispose.js";
import { CachedInstance } from "./cached-instance.js";
import type { ValueFactory } from "./lifecycle-factory.js";

/**
 * Scoped lifecycle implementation that maintains one instance per scope.
 *
 * This lifecycle strategy creates a new instance the first time it's requested within
 * a scope and reuses that instance for all subsequent requests within the same scope.
 * When a new scope is created, a fresh instance is created for that scope. This is
 * ideal for request-scoped services in web applications where you want isolation
 * between different requests but sharing within a single request.
 *
 * **Characteristics:**
 * - **Instance Creation**: Lazy (created on first access within each scope)
 * - **Instance Sharing**: Shared within the same scope only
 * - **Memory Usage**: Medium (one instance per active scope)
 * - **Disposal**: Instance is disposed when the scope is disposed
 * - **Isolation**: Each scope has its own instance
 *
 * **Use Cases:**
 * - Request-scoped services in web applications
 * - Database transactions (one per request)
 * - User context services
 * - Request-specific configuration
 * - Services that maintain state during a workflow
 * @implements {ServiceLifecycle}
 */
export class ScopedLifecycle implements ConfigurableServiceLifecycle {
	public readonly lifetime = "scoped" as const;
	public readonly valueOwnership = "owned" as const;
	/**
	 * The factory, the instance of this scope, and the disposal state.
	 * @private
	 */
	private readonly _cache = new CachedInstance(this.lifetime);

	/** True while the cleanup of the cache has work to wait for. */
	get needsCleanup(): boolean {
		return this._cache.needsCleanup;
	}

	/**
	 * Sets the factory function that will be used to create instances within this scope.
	 *
	 * This method must be called before getInstance() to provide the creation logic.
	 * The factory will be called once per scope when the first instance is requested.
	 *
	 * @param {Function} factory - The factory function that creates the service instance
	 * @throws {Error} If the factory is not a function
	 */
	public setFactory(factory: ValueFactory): void {
		this._cache.setFactory(factory);
	}

	/**
	 * Gets or creates the scoped instance within this scope.
	 *
	 * On the first call within this scope, this method resolves the factory
	 * arguments, creates the instance using the registered factory, and stores it
	 * for reuse within the same scope. All subsequent calls within the same scope
	 * return the same instance without resolving arguments.
	 *
	 * **Note:** Each scope maintains its own instance. Different scopes will have
	 * different instances even if they use the same factory.
	 *
	 * @template T - The type of the service instance
	 * @param source - Resolves the factory arguments (only on creation within this scope) and receives each created value
	 * @param resolver - Passed to `source` unchanged
	 * @returns {T} The scoped instance
	 * @throws {Error} If no factory has been registered
	 * @throws {Error} If the factory function throws an error during instance creation
	 */
	public getInstance<T, TResolver>(
		source: InstanceSource<TResolver>,
		resolver: TResolver,
	): T {
		return this._cache.getInstance<T, TResolver>(source, resolver);
	}

	/**
	 * Creates a new scope with the same factory configuration.
	 *
	 * This method creates a fresh ScopedLifecycle instance that shares the same
	 * factory function but maintains its own instance state. Each new scope will
	 * create its own instance when getInstance() is first called, providing
	 * isolation between different scopes.
	 *
	 * @returns {ScopedLifecycle} A new ScopedLifecycle instance for the new scope
	 * @throws {Error} If this scope has been disposed
	 * @throws {Error} If no factory is available to copy to the new scope
	 */
	public createScope(): ScopedLifecycle {
		const factory = this._cache.factoryForNewScope();
		const lifecycle = new ScopedLifecycle();
		lifecycle.setFactory(factory);
		return lifecycle;
	}

	/**
	 * Stops new resolutions before the owning container starts its cleanup.
	 */
	public close(
		mode: DisposalMode,
		reportUnawaitedFailure: UnawaitedFailureSink,
	): void {
		this._cache.close(mode, reportUnawaitedFailure);
	}

	/**
	 * Disposes the scoped instance and cleans up resources.
	 *
	 * This method disposes the current instance if it exists and implements the
	 * dispose pattern. It also marks this scope as disposed, preventing further
	 * use. If the instance has a dispose() method, it will be called to allow
	 * the service to clean up its own resources.
	 *
	 * After disposal, this scope cannot be used to create new instances or
	 * create new scopes.
	 */
	public dispose(): void {
		this._cache.dispose();
	}

	/**
	 * Asynchronously disposes the scoped lifecycle. For a Promise instance,
	 * it waits for the value and invokes that value's cleanup hook.
	 */
	public async disposeAsync(): Promise<void> {
		await this._cache.disposeAsync();
	}

	/**
	 * Indicates whether this scope has been disposed.
	 *
	 * Once a scope is disposed, it cannot be used to create instances or
	 * create new scopes. This property helps identify disposed scopes and
	 * prevent their accidental reuse.
	 *
	 * @returns {boolean} True if the scope has been disposed, false otherwise
	 */
	public get isDisposed(): boolean {
		return this._cache.isDisposed;
	}
}
