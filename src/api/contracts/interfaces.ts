import type { DisposalSignal } from "../../core/contracts.js";
import type { ServiceContainerToken } from "../container.js";
import type {
	InterfaceToken,
	InterfaceTokenService,
	RegisteredInterfaceToken,
} from "../interface-token.js";
import type {
	MultiRegistrationKey,
	MultiRegistrationService,
	ScopeValuesOf,
	SingleRegistrationKey,
} from "./types.js";

/** Options for `disposeAsync()`. */
export interface DisposeAsyncOptions {
	/**
	 * Stops the wait for cleanup that has not settled one task after the
	 * signal aborts. Each such cleanup becomes a failure with
	 * `signal.reason`, and the disposal goes on with the other services. A
	 * cleanup that fails later goes to the diagnostics listener.
	 *
	 * For a time limit, abort an `AbortController` from `setTimeout()`. The
	 * timer of `AbortSignal.timeout()` does not keep the process alive, so the
	 * process can end before the limit.
	 */
	readonly signal?: DisposalSignal;
}

/**
 * Options for `startScope()` and `runInScope()`. `values` holds one value for
 * each key that `declareScopeValue()` declared, and it is required when there is
 * such a key. The scope reads the values once, when it starts. It never cleans
 * them up: they belong to you.
 *
 * @template TRegistry - The registry of the container that starts the scope
 */
export type ScopeOptions<TRegistry> =
	{} extends ScopeValuesOf<TRegistry>
		? { readonly values?: ScopeValuesOf<TRegistry> }
		: { readonly values: ScopeValuesOf<TRegistry> };

/**
 * The options argument of `startScope()` and `runInScope()`. It is required
 * when the registry has declared scope values. Use it in a generic function
 * that starts a scope: `(container, ...options: ScopeArguments<TRegistry>)`.
 *
 * @template TRegistry - The registry of the container that starts the scope
 */
export type ScopeArguments<TRegistry> =
	{} extends ScopeValuesOf<TRegistry>
		? [options?: ScopeOptions<TRegistry>]
		: [options: ScopeOptions<TRegistry>];

/**
 * Resolves registered services. The root container and every scope implement
 * this interface, and factories receive it as their parameter. A singleton
 * factory receives the singleton resolver of the root container, which
 * rejects a scoped service.
 *
 * @template TRegistry - The service registry type mapping string keys to service types
 */
export interface ServiceContainer<TRegistry extends Record<string, any>> {
	/**
	 * Exists only for the type check: TypeScript compares registries through it.
	 * @internal
	 */
	readonly "~registry"?: TRegistry;

	/** Resolves a registered interface through its type-safe token. */
	get<TToken extends InterfaceToken<unknown, string>>(
		token: RegisteredInterfaceToken<TRegistry, TToken>,
	): InterfaceTokenService<TToken>;

	/**
	 * Resolves the service of a key with one registration.
	 * Use `getAll()` for a key with multiple registrations.
	 *
	 * @template K - A single-registration key from the registry
	 * @param key - The string key identifying the service (must be registered)
	 * @returns An instance of the service with inferred type
	 * @throws {Error} If the key has multiple registrations
	 */
	get<K extends SingleRegistrationKey<TRegistry>>(
		key: K extends InterfaceToken<unknown, string> ? never : K,
	): TRegistry[K];

	/**
	 * Returns the current container or scope through its identity token.
	 * Constructor values are not service keys.
	 */
	get(token: typeof ServiceContainerToken): ServiceContainer<TRegistry>;

	/**
	 * Resolves all services of a key with multiple registrations, in
	 * registration order. Use `get()` for a key with one registration.
	 *
	 * @template K - A multi-registration key from the registry
	 * @param key - The string key that the `add*()` methods registered
	 * @returns An array of service instances
	 * @throws {Error} If the key has one registration
	 */
	getAll<K extends string & MultiRegistrationKey<TRegistry>>(
		key: K extends InterfaceToken<unknown, string> ? never : K,
	): MultiRegistrationService<TRegistry[K]>[];

	/**
	 * Creates a new scope with the same type safety. Each scope needs its own
	 * values, also a scope that another scope starts.
	 *
	 * @param options - The values of the declared scope values
	 * @returns A new scope with the same registry
	 * @throws {InvalidScopeValuesError} If a value is missing or not declared
	 */
	startScope(
		...options: ScopeArguments<TRegistry>
	): ServiceContainer<TRegistry>;

	/**
	 * Runs `work` in a new scope and disposes the scope when the work is
	 * complete, also when it fails.
	 *
	 * The scope ends before the returned Promise settles. Do not return a scoped
	 * service, or a stream that still reads from one.
	 *
	 * If the work fails, the Promise rejects with the error of the work. A
	 * cleanup that also fails then goes to `UNAWAITED_CLEANUP_FAILED`. If only
	 * the cleanup fails, the Promise rejects with a `DisposalError`.
	 *
	 * @param work - Receives the scope. It can be sync or async.
	 * @param options - The values of the declared scope values
	 * @returns The awaited result of the work
	 */
	runInScope<T>(
		work: (scope: ServiceContainer<TRegistry>) => T,
		...options: ScopeArguments<TRegistry>
	): Promise<Awaited<T>>;

	/**
	 * Disposes of all services and cleans up resources.
	 *
	 * The container invokes consumer cleanup before dependency cleanup.
	 * It attempts all cleanup operations and then throws one `DisposalError`
	 * with the original failures. It does not write cleanup errors to the
	 * console. If cleanup needs a Promise, this method starts cleanup but cannot
	 * wait. The `DisposalError` contains a `TypeError`. Use `disposeAsync()` for
	 * asynchronous cleanup.
	 */
	dispose(): void;

	/**
	 * Asynchronously disposes of all services and awaits any returned Promises.
	 *
	 * Services can implement `[Symbol.asyncDispose]` or return a Promise from
	 * `dispose()`. This method also waits for stored Promise values and cleans
	 * their resolved values. The container cleans consumers before dependencies.
	 * Independent handlers run in parallel. One rejection does not stop other
	 * cleanup. This method then rejects with one `DisposalError`.
	 *
	 * With `options.signal`, the disposal stops waiting for a cleanup that has
	 * not settled one task after the signal aborts. The services with cleanup
	 * work below a consumer cleanup that it stopped waiting for, and the
	 * cleanups that still wait for a slot, are failures with `signal.reason`.
	 * They start later, in the background, once their consumers settled or a
	 * slot frees, so consumers still come before their dependencies; their
	 * failures go to `UNAWAITED_CLEANUP_FAILED`. They stay open while a
	 * consumer cleanup never settles, and in a scope they do not start once the
	 * root started its disposal. A cleanup that the disposal stopped waiting
	 * for can still run after it settled. A later call while the disposal runs
	 * stops only its own wait when its signal aborts.
	 */
	disposeAsync(options?: DisposeAsyncOptions): Promise<void>;

	/**
	 * TC39 explicit-resource-management hook for the `using` syntax.
	 * Equivalent to `dispose()`.
	 */
	[Symbol.dispose](): void;

	/**
	 * TC39 explicit-resource-management hook for the `await using` syntax.
	 * Equivalent to `disposeAsync()`.
	 */
	[Symbol.asyncDispose](): Promise<void>;
}

/**
 * A root container that owns its local singleton registrations.
 *
 * `ContainerBuilder.build()` returns this type. `startScope()` returns a
 * `ServiceContainer` scope that cannot lend singleton registrations.
 */
export interface RootServiceContainer<TRegistry extends Record<string, any>>
	extends ServiceContainer<TRegistry> {
	readonly [Symbol.toStringTag]: "KizunaRootServiceContainer";
}
