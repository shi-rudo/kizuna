import type {
	CreateInstance,
	DisposalMode,
	DisposalSignal,
} from "../core/contracts.js";
import type {
	DiagnosticContainerKind,
	DiagnosticsReporter,
} from "../core/diagnostics.js";
import {
	CaptiveDependencyError,
	CircularDependencyError,
	ContainerDisposedError,
	DisposalError,
	type DisposalFailure,
	DisposalInProgressError,
	type DisposalOperation,
	InvalidScopeValuesError,
	InvalidServiceKeyError,
	type RegistrationKind,
	RegistrationKindError,
	ScopeRequiredError,
	ServiceNotRegisteredError,
	ServiceResolutionError,
	SingletonBorrowError,
	type SingletonBorrowFailureReason,
} from "../core/errors.js";
import { isThenable } from "../core/services/async-dispose.js";
import {
	type DisposalAttempt,
	disposeByPlan,
	disposeInSequence,
	isStartingCleanup,
	watchAbort,
} from "../core/services/disposal-order.js";
import { observeDiscardedPromise } from "../core/services/promise-value.js";
import {
	beginResolution,
	endResolution,
	resolutions,
} from "../core/services/resolution-log.js";
import type { ServiceCatalog } from "../core/services/service-catalog.js";
import {
	RootOwnership,
	type ScopeValues,
	type ServiceOwnership,
} from "../core/services/service-ownership.js";
import {
	holdValue,
	reportValueCreated,
	resolveDependency,
	type ServiceWrapper,
	trackCreation,
	trackTransient,
} from "../core/services/service-wrapper.js";
import {
	type BorrowableSingletonSource,
	type BorrowedSingletonReference,
	borrowableSourceCapability,
} from "./borrowed-singleton-capability.js";
import { ensureOnlyOption, isPlainObject } from "./build-options.js";
import type {
	DisposeAsyncOptions,
	ScopeArguments,
	ServiceContainer,
} from "./contracts/interfaces.js";
import type {
	MultiRegistrationKey,
	MultiRegistrationService,
	ServiceRegistry,
	SingleRegistrationKey,
} from "./contracts/types.js";
import type {
	InterfaceToken,
	InterfaceTokenService,
	RegisteredInterfaceToken,
} from "./interface-token.js";
import { ResolutionStack } from "./resolution-stack.js";

export type { DisposalFailure, DisposalOperation } from "../core/errors.js";

export { CircularDependencyError, DisposalError } from "../core/errors.js";

/** Stable identity token that resolves the current container or scope. */
export const ServiceContainerToken: unique symbol = Symbol.for(
	"@shirudo/kizuna.ServiceContainer",
);

/** Resolves one service through a container. Created once, so a step allocates no closure. */
const resolveService = (
	service: ServiceWrapper,
	container: Container<ServiceRegistry>,
): unknown => service.resolve(container);

/**
 * How a container relates to its root, where it reports diagnostic events,
 * and how many async cleanups it runs at once. Scopes inherit the reporter
 * and the limit of their root.
 * @internal
 */
export interface ContainerContext {
	readonly kind: DiagnosticContainerKind;
	readonly diagnostics: DiagnosticsReporter;
	readonly maxAsyncDisposalConcurrency: number;
	/** The singleton resolver of the root. A scope receives it from its root. */
	readonly singletons?: Container<ServiceRegistry>;
	/** The root container that a singleton resolver resolves for. */
	readonly owner?: Container<ServiceRegistry>;
	/** True for a root that rejects scoped services. */
	readonly scopeRequired?: boolean;
}

/**
 * Runtime container that resolves registered services.
 *
 * `ContainerBuilder.build()` creates the root container. `startScope()`
 * creates a scope with the same registrations. A container takes the service
 * of a registration from its {@link ServiceOwnership} on the first resolution
 * and keeps it for later lookups.
 *
 * A root also creates its singleton resolver, a third kind of container. The
 * root and all of its scopes resolve every singleton through it, so a
 * singleton factory receives the same resolver from each of them. The resolver
 * resolves singleton and transient services and rejects a scoped service with
 * a {@link CaptiveDependencyError}, also when a singleton keeps the resolver
 * and uses it later. It owns nothing: its lifecycle methods act on the root.
 *
 * @template TRegistry - The service registry type mapping string keys to service types
 */
export class Container<TRegistry extends ServiceRegistry>
	implements ServiceContainer<TRegistry>, BorrowableSingletonSource
{
	private readonly catalog: ServiceCatalog;
	private readonly ownership: ServiceOwnership;
	/**
	 * The services of keys with one registration that this container has. It is
	 * the map of the ownership itself, read once here so that a warm `get()`
	 * costs one map lookup and no call. The ownership clears it, never replaces it.
	 */
	private readonly services: ReadonlyMap<string, ServiceWrapper>;
	/** The services of keys with multiple registrations, held like `services`. */
	private readonly groups: ReadonlyMap<string, readonly ServiceWrapper[]>;
	/**
	 * The cached values that the root and its containers are creating. It is
	 * the array of the catalog, read once here, so a resolution step outside a
	 * creation costs one length check.
	 */
	private readonly creating: readonly unknown[];
	private readonly kind: DiagnosticContainerKind;
	private readonly diagnostics: DiagnosticsReporter;
	private readonly maxAsyncDisposalConcurrency: number;
	/** The resolver of all singletons. A singleton resolver is its own. */
	private readonly singletons: Container<ServiceRegistry>;
	/** Set only for a singleton resolver: the root that it resolves for. */
	private readonly owner: Container<ServiceRegistry> | undefined;
	/** True only for a root that rejects scoped services. */
	private readonly scopeRequired: boolean;
	private _disposed = false;
	/**
	 * The running `disposeAsync()` cleanup. A concurrent call waits for it and
	 * observes the same result. It is cleared once the cleanup settles, so a
	 * later call is a no-op.
	 */
	private _asyncDisposal: Promise<void> | undefined;
	/**
	 * True while `disposeAsync()` cleans up, until the owned services are
	 * released. The disposal report after that is not cleanup anymore.
	 */
	private _cleaning = false;

	get [Symbol.toStringTag]():
		| "KizunaRootServiceContainer"
		| "KizunaServiceScope" {
		return this.kind === "root"
			? "KizunaRootServiceContainer"
			: "KizunaServiceScope";
	}

	/**
	 * Keys currently being resolved on this container, in resolution order.
	 * It detects dependency cycles at resolve time (see
	 * {@link CircularDependencyError}) and provides the path of a created value.
	 */
	private readonly _resolution = new ResolutionStack();

	protected constructor(
		catalog: ServiceCatalog,
		ownership: ServiceOwnership,
		context: ContainerContext,
	) {
		this.catalog = catalog;
		this.ownership = ownership;
		this.services = ownership.services;
		this.groups = ownership.groups;
		this.creating = catalog.creating;
		this.kind = context.kind;
		this.diagnostics = context.diagnostics;
		this.maxAsyncDisposalConcurrency = context.maxAsyncDisposalConcurrency;
		this.owner = context.owner;
		this.scopeRequired = !context.owner && context.scopeRequired === true;
		this.singletons = context.owner
			? this
			: (context.singletons ??
				new Container<ServiceRegistry>(catalog, ownership, {
					...context,
					owner: this,
				}));
	}

	/** Creates the root container of a catalog. */
	static createRoot<TRootRegistry extends ServiceRegistry>(
		catalog: ServiceCatalog,
		context: Omit<ContainerContext, "kind">,
	): Container<TRootRegistry> {
		return new Container<TRootRegistry>(catalog, new RootOwnership(catalog), {
			...context,
			kind: "root",
		});
	}

	/**
	 * Type-safe service resolution with autocompletion and type inference.
	 */
	get<TToken extends InterfaceToken<unknown, string>>(
		token: RegisteredInterfaceToken<TRegistry, TToken>,
	): InterfaceTokenService<TToken>;
	get<K extends SingleRegistrationKey<TRegistry>>(
		key: K extends InterfaceToken<unknown, string> ? never : K,
	): TRegistry[K];
	get(token: typeof ServiceContainerToken): ServiceContainer<TRegistry>;
	get(keyOrType: keyof TRegistry | typeof ServiceContainerToken): unknown {
		this.ensureNotDisposed();

		if (keyOrType === ServiceContainerToken) {
			this.ensureRootOpen();
			return this;
		}

		if (typeof keyOrType !== "string") {
			throw new InvalidServiceKeyError(
				keyOrType,
				"Service keys must be strings or ServiceContainerToken",
			);
		}

		return this.resolveSingle(
			keyOrType,
			this.services.get(keyOrType) ?? this.obtainSingle(keyOrType),
		);
	}

	getAll<K extends string & MultiRegistrationKey<TRegistry>>(
		key: K extends InterfaceToken<unknown, string> ? never : K,
	): MultiRegistrationService<TRegistry[K]>[];
	getAll(key: string): unknown[] {
		this.ensureNotDisposed();
		if (typeof key !== "string") {
			throw new InvalidServiceKeyError(key, "Service keys must be strings");
		}

		return this.resolveMulti(
			key,
			this.groups.get(key) ?? this.obtainGroup(key),
		);
	}

	/**
	 * Resolves one declared constructor dependency. A key with multiple
	 * registrations resolves to all of its services.
	 * @internal
	 */
	[resolveDependency](key: string): unknown {
		this.ensureNotDisposed();
		this.catalog.injecting++;
		try {
			return this.resolveDeclared(key);
		} finally {
			this.catalog.injecting--;
		}
	}

	private resolveDeclared(key: string): unknown {
		const service = this.services.get(key);
		if (service) {
			return this.resolveSingle(key, service);
		}
		const group = this.groups.get(key);
		if (group) {
			return this.resolveMulti(key, group);
		}
		return this.catalog.groups.has(key)
			? this.resolveMulti(key, this.obtainGroup(key))
			: this.resolveSingle(key, this.obtainSingle(key));
	}

	/**
	 * Reports a value that a lifecycle created during a resolution on this
	 * container.
	 * @internal
	 */
	[reportValueCreated](service: ServiceWrapper, value: unknown): void {
		if (service.getLifetime() === "transient") {
			this.catalog.transientValue(service, value, this.ownership.held);
		}
		this.diagnostics.serviceCreated(
			service,
			this.kind,
			this._resolution,
			value,
		);
	}

	/**
	 * Runs the creation of a cached value. Each key that the creation resolves
	 * on the root or on one of its containers becomes a dependency of the value.
	 * @internal
	 */
	[trackCreation](service: ServiceWrapper, create: CreateInstance): void {
		const { catalog } = this;
		const { held } = this.ownership;
		// bind() and not a closure: a pending Promise can keep this function, and
		// a closure would keep `create` and this container in memory with it.
		catalog.track(service, (level) =>
			create(
				level,
				held,
				catalog.orderBefore.bind(catalog, service.observed, level.keys),
			),
		);
	}

	/** @internal */
	[holdValue](value: unknown, registration: object): void {
		this.ownership.held.hold(value, registration);
	}

	/** @internal */
	[trackTransient](service: ServiceWrapper, create: () => void): void {
		this.catalog.trackTransient(service, create);
	}

	/**
	 * Resolves a key with one registration and wraps resolution failures. A
	 * singleton resolves through the singleton resolver of the root. During
	 * the creation of a cached value, a key that resolves becomes a dependency
	 * of the value. A failed lookup adds nothing: a factory can catch it.
	 */
	private resolveSingle(key: string, service: ServiceWrapper): unknown {
		try {
			this.ensureRootOpen();
			const value =
				this.creating.length > 0
					? this.catalog.observe(key, () => this.track(key, service))
					: this.track(key, service);
			if (this.creating.length > 0) {
				if (service.getLifetime() !== "transient") {
					this.catalog.resolvedValue(value, this.ownership.held);
				}
			} else if (this.catalog.transientObserved) {
				this.catalog.noteTransientLookup(key);
			}
			return value;
		} catch (error) {
			throw this.resolutionFailure(key, error);
		}
	}

	/**
	 * Runs one resolution step on the stack of this container. One stack holds
	 * every singleton that is being created, so a second resolution of such a
	 * singleton is a cycle, whichever container asks for it.
	 * @throws {CaptiveDependencyError} If a singleton resolver meets a scoped service
	 * @throws {ScopeRequiredError} If a root that rejects them meets a scoped service
	 */
	private track(key: string, service: ServiceWrapper): unknown {
		if (
			service.getLifetime() === "scoped" &&
			(this.owner ||
				this.scopeRequired ||
				(this.kind === "root" && service.isScopeValue()))
		) {
			throw this.scopedRejection([...this._resolution.path, key]);
		}
		const resolver =
			service.getLifetime() === "singleton" ? this.singletons : this;
		const value = resolver._resolution.track(
			key,
			resolveService,
			service,
			resolver,
		);
		// The root can start its disposal while a scope creates a value. The scope
		// then hands out no cached value: it can hold a singleton that the root
		// closes. A transient value goes to the caller, who owns it.
		if (this.ownership.root.isClosed && service.getLifetime() !== "transient") {
			observeDiscardedPromise(value);
			throw new ContainerDisposedError();
		}
		return value;
	}

	/**
	 * Resolves the services of one multi-registration key into a new array that
	 * the caller owns. A singleton resolves through the singleton resolver. A
	 * loop into an array of the final length was about 15 % faster than `map()`
	 * with a closure in the benchmarks. Reusing one array saved no further time.
	 */
	private static resolveMembers(
		group: readonly ServiceWrapper[],
		container: Container<ServiceRegistry>,
	): unknown[] {
		const values = new Array<unknown>(group.length);
		for (let index = 0; index < group.length; index++) {
			const service = group[index];
			values[index] =
				container.owner || service.getLifetime() !== "singleton"
					? service.resolve(container)
					: Container.resolveSingletonMember(service, container.singletons);
		}
		return values;
	}

	/**
	 * Resolves a multi-registration key whose services are all singletons for a
	 * root or a scope. The key goes on the stack of the singleton resolver once
	 * for the whole key, so a singleton under the key that resolves the key
	 * again is a cycle. One step for the key costs less than one step for each
	 * service in the benchmarks.
	 */
	private static resolveSingletonKey(
		group: readonly ServiceWrapper[],
		container: Container<ServiceRegistry>,
	): unknown[] {
		const singletons = container.singletons;
		return singletons._resolution.track(
			group[0].getName(),
			Container.resolveMembers,
			group,
			singletons,
		);
	}

	/**
	 * Resolves a singleton under a multi-registration key that also holds a
	 * scoped or transient service. For a root or a scope, the key goes on the
	 * stack of the singleton resolver only while this singleton is resolved, so
	 * a singleton under the key that resolves the key again is a cycle. A scoped
	 * or transient service under the key is not on that stack: it can resolve
	 * the key again in another scope, and a singleton that it resolves gets a
	 * path without the key. The singleton resolver itself already has the key
	 * on its stack and does not call this method.
	 */
	private static resolveSingletonMember(
		service: ServiceWrapper,
		singletons: Container<ServiceRegistry>,
	): unknown {
		return singletons._resolution.track(
			service.getName(),
			resolveService,
			service,
			singletons,
		);
	}

	/** Takes the service of a key with one registration on its first use. */
	private obtainSingle(key: string): ServiceWrapper {
		let service: ServiceWrapper | undefined;
		try {
			service = this.ownership.obtainSingle(key);
		} catch (error) {
			throw this.resolutionFailure(key, error);
		}
		if (!service) {
			throw this.catalog.groups.has(key)
				? new RegistrationKindError(key, "multi")
				: new ServiceNotRegisteredError(key);
		}
		return service;
	}

	/** Takes the services of a key with multiple registrations on its first use. */
	private obtainGroup(key: string): readonly ServiceWrapper[] {
		let group: readonly ServiceWrapper[] | undefined;
		try {
			group = this.ownership.obtainGroup(key);
		} catch (error) {
			throw this.resolutionFailure(key, error, "multi");
		}
		if (!group) {
			throw this.catalog.singles.has(key)
				? new RegistrationKindError(key, "single")
				: new ServiceNotRegisteredError(key);
		}
		return group;
	}

	startScope(
		...options: ScopeArguments<TRegistry>
	): ServiceContainer<TRegistry> {
		this.ensureNotDisposed();
		this.ensureRootOpen();
		ensureOnlyOption("startScope", "values", options[0]);
		const values = this.scopeValuesFrom(
			(options[0] as { values?: unknown } | undefined)?.values,
		);
		const ownership = this.ownership.forNewScope(values);
		const creation = this.catalog.runningCreation();
		if (values && creation) {
			ownership.held.lend(values.values(), creation);
		}

		const scope = new Container<TRegistry>(this.catalog, ownership, {
			kind: "scope",
			diagnostics: this.diagnostics,
			maxAsyncDisposalConcurrency: this.maxAsyncDisposalConcurrency,
			singletons: this.singletons,
		});
		this.diagnostics.scopeStarted();
		return scope;
	}

	/**
	 * Copies the values of a new scope, so a later change does not reach it.
	 * @throws {InvalidScopeValuesError} If a key is missing or not declared, or
	 * if a value is a thenable
	 */
	private scopeValuesFrom(values: unknown): ScopeValues | undefined {
		if (values === undefined && this.catalog.scopeValues.length === 0) {
			return undefined;
		}
		const valid = isPlainObject(values);
		const given = new Map(valid ? Object.entries(values) : []);
		const declared = this.catalog.scopeValues.map((service) =>
			service.getName(),
		);
		const missing = declared.filter((key) => !given.has(key));
		const unknown = [...given.keys()].filter((key) => !declared.includes(key));
		// The scope cannot tell who owns what a thenable gives, and awaiting it
		// could start a query.
		const thenable = declared.filter((key) => isThenable(given.get(key)));
		if (!valid || [...missing, ...unknown, ...thenable].length > 0) {
			throw new InvalidScopeValuesError(missing, unknown, thenable);
		}
		return given;
	}

	async runInScope<T>(
		work: (scope: ServiceContainer<TRegistry>) => T,
		...options: ScopeArguments<TRegistry>
	): Promise<Awaited<T>> {
		const scope = this.startScope(...options);
		let result: Awaited<T>;
		try {
			result = await work(scope);
		} catch (error) {
			// The caller gets the error of the work, so only the listener can
			// report a cleanup that fails too.
			await scope.disposeAsync().catch((reason: unknown) => {
				for (const failure of reason instanceof DisposalError
					? reason.failures
					: []) {
					this.diagnostics.unawaitedFailureSink(
						failure.serviceKey,
						failure.lifetime,
						failure.operation,
					)(failure.error);
				}
			});
			throw error;
		}
		await scope.disposeAsync();
		return result;
	}

	/**
	 * Creates a restricted resolver for one directly owned root singleton.
	 * @internal
	 */
	[borrowableSourceCapability](key: string): BorrowedSingletonReference {
		this.ensureNotDisposed();
		const refusal = (reason: SingletonBorrowFailureReason, detail: string) =>
			new SingletonBorrowError(
				key,
				reason,
				`Cannot borrow service '${key}'. ${detail}`,
			);

		if (this.kind !== "root") {
			throw refusal(
				"SOURCE_IS_SCOPE",
				`The source is a scope. Use its root container.`,
			);
		}

		if (this.catalog.groups.has(key)) {
			throw refusal(
				"MULTI_REGISTRATION",
				`Multi-service registrations are not supported.`,
			);
		}

		const registration = this.catalog.singles.get(key);
		if (!registration) {
			throw refusal("NOT_REGISTERED", `The source has no such registration.`);
		}

		const lifetime = registration.getLifetime();
		if (lifetime !== "singleton") {
			throw refusal(
				"NOT_SINGLETON",
				`The source registration is ${lifetime}, not singleton.`,
			);
		}

		if (!registration.ownsSingletonValue()) {
			throw refusal("NOT_OWNED", `The source does not own this singleton.`);
		}

		return Object.freeze({
			resolve: () => this.get(key as never),
		});
	}

	/**
	 * Disposes all owned services. Cleanup failures do not stop later cleanup.
	 * After all cleanup completes, this method throws one `DisposalError` that
	 * contains the original failures.
	 *
	 * A call after the disposal settled is a no-op. A call while
	 * `disposeAsync()` still runs throws a `DisposalInProgressError`, because
	 * it cannot wait for that cleanup. A cleanup hook that calls this method
	 * before its first `await` gets no error.
	 */
	dispose(): void {
		if (this.owner) {
			this.owner.dispose();
			return;
		}
		if (this._disposed) {
			if (this._cleaning && !isStartingCleanup(this.ownership)) {
				throw new DisposalInProgressError();
			}
			return;
		}
		this._disposed = true;
		this.closeOwnedLifecycles("sync");

		let failures: readonly DisposalFailure[];
		try {
			failures = this.toDisposalFailures(
				disposeInSequence(this.ownership.disposalSequence(), this.ownership),
				"dispose",
			);
		} finally {
			this.ownership.release();
		}

		this.finishDisposal("sync", failures);
	}

	/**
	 * Asynchronously disposes the container and awaits all service-owned async
	 * cleanup. This includes resolved values from singleton and scoped Promise
	 * factories.
	 *
	 * Independent dispose handlers run in parallel, at most
	 * `maxAsyncDisposalConcurrency` at once if that build option is set. A
	 * dependency starts only after all of its consumer groups settle. Rejections do not stop other
	 * cleanup. After all cleanup settles, this method throws one
	 * `DisposalError` with the original failures.
	 *
	 * A call while the cleanup runs waits for it and observes the same success
	 * or `DisposalError`. A call after the cleanup settled is a no-op. A call
	 * that a cleanup hook of this container makes before its first `await`
	 * resolves at once. This also applies to the hook of a Promise value.
	 * After an `await`, a hook must not wait for this call.
	 * Such a hook waits for itself, and the disposal never finishes (ADR-014).
	 */
	async disposeAsync(options?: DisposeAsyncOptions): Promise<void> {
		if (this.owner) {
			return this.owner.disposeAsync(options);
		}
		// Before the close, so a second call can still clean up.
		ensureOnlyOption("disposeAsync", "signal", options);
		const signal = options?.signal;
		if (this._asyncDisposal && !isStartingCleanup(this.ownership)) {
			return signal
				? waitUnlessAborted(this._asyncDisposal, signal)
				: this._asyncDisposal;
		}
		if (this._disposed) {
			return;
		}
		if (signal && !signal.addEventListener) {
			throw new TypeError("signal must be an AbortSignal");
		}
		this._disposed = true;
		this._asyncDisposal = this.disposeOwnedServicesAsync(signal);
		try {
			await this._asyncDisposal;
		} finally {
			this._asyncDisposal = undefined;
		}
	}

	/**
	 * Closes the owned lifecycles, then awaits their asynchronous cleanup.
	 * When `signal` aborts, it stops waiting for cleanup that has not settled.
	 */
	private async disposeOwnedServicesAsync(
		signal?: DisposalSignal,
	): Promise<void> {
		this._cleaning = true;
		this.closeOwnedLifecycles("async");

		let failures: readonly DisposalFailure[];
		try {
			failures = this.toDisposalFailures(
				await disposeByPlan(
					this.ownership.disposalPlan(),
					this.ownership,
					this.maxAsyncDisposalConcurrency,
					signal,
					(service, error) =>
						this.diagnostics.unawaitedFailureSink(
							service.getName(),
							service.getLifetime(),
							"disposeAsync",
						)(error),
				),
				"disposeAsync",
			);
		} finally {
			this.ownership.release();
			this._cleaning = false;
		}

		this.finishDisposal("async", failures);
	}

	/**
	 * TC39 `using` hook — equivalent to `dispose()`.
	 */
	[Symbol.dispose](): void {
		this.dispose();
	}

	/**
	 * TC39 `await using` hook — equivalent to `disposeAsync()`.
	 */
	async [Symbol.asyncDispose](): Promise<void> {
		await this.disposeAsync();
	}

	/**
	 * Closes every owned lifecycle before any cleanup runs. A factory that
	 * disposes its own container then cannot hand out a value.
	 */
	private closeOwnedLifecycles(mode: DisposalMode): void {
		this.ownership.close(mode, this.diagnostics);
	}

	private toDisposalFailures(
		attempts: readonly DisposalAttempt<ServiceWrapper>[],
		operation: DisposalOperation,
	): readonly DisposalFailure[] {
		return attempts.map(({ service, error }) =>
			Object.freeze({
				serviceKey: service.getName(),
				lifetime: service.getLifetime(),
				operation,
				error,
			}),
		);
	}

	/** Reports the finished disposal, then throws its failures. */
	private finishDisposal(
		mode: DisposalMode,
		failures: readonly DisposalFailure[],
	): void {
		this.diagnostics.containerDisposed(this.kind, mode, failures.length);
		if (failures.length > 0) {
			throw new DisposalError(
				failures.map((failure) => failure.error),
				undefined,
				failures,
			);
		}
	}

	/** True once this container, or the root of a singleton resolver, is disposed. */
	private get isDisposed(): boolean {
		return (this.owner ?? this)._disposed;
	}

	/**
	 * A scope stops resolving once its root starts its disposal, also for
	 * services that it resolved before. They can hold singletons that the root
	 * disposes. A resolution wraps the error with the key.
	 */
	private ensureRootOpen(): void {
		if (this.ownership.root.isClosed) {
			throw new ContainerDisposedError();
		}
	}

	private ensureNotDisposed(): void {
		if (this.isDisposed) {
			throw new ContainerDisposedError();
		}
	}

	private resolveMulti(
		typeName: string,
		resolvers: readonly ServiceWrapper[],
	): any[] {
		try {
			this.ensureRootOpen();
			if (this.owner || this.scopeRequired) {
				for (const service of resolvers) {
					if (service.getLifetime() === "scoped") {
						throw this.scopedRejection([...this._resolution.path, typeName]);
					}
				}
			}
			const values =
				this.creating.length > 0
					? this.catalog.observe(typeName, () =>
							this.trackGroup(typeName, resolvers),
						)
					: this.trackGroup(typeName, resolvers);
			if (this.creating.length > 0) {
				for (let index = 0; index < resolvers.length; index++) {
					if (resolvers[index].getLifetime() !== "transient") {
						this.catalog.resolvedValue(values[index], this.ownership.held);
					}
				}
			}
			if (this.creating.length === 0 && this.catalog.transientObserved) {
				this.catalog.noteTransientLookup(typeName);
			}
			return values;
		} catch (error) {
			throw this.resolutionFailure(typeName, error, "multi");
		}
	}

	/**
	 * Check the whole group before the catalog records a successful lookup.
	 * A later transient can close the container after a cached member passed
	 * its own checks. A factory that catches this failure gains no dependency.
	 */
	private trackGroup(key: string, group: readonly ServiceWrapper[]): unknown[] {
		const resolveMembers =
			!this.owner && this.catalog.singletonKeys.has(key)
				? Container.resolveSingletonKey
				: Container.resolveMembers;
		const start = beginResolution();
		let failed = true;
		try {
			const values = this._resolution.track(key, resolveMembers, group, this);
			if (
				(this.ownership.root.isClosed || this.isDisposed) &&
				group.some((service) => service.getLifetime() !== "transient")
			) {
				throw new ContainerDisposedError();
			}
			failed = false;
			return values;
		} finally {
			// A call can overflow the stack, a decrement cannot.
			resolutions.open--;
			endResolution(start, failed, false);
		}
	}

	/** The error for a scoped service that this container must not resolve. */
	private scopedRejection(path: string[]): Error {
		return this.owner
			? new CaptiveDependencyError(path)
			: new ScopeRequiredError(path);
	}

	/**
	 * Returns the error to throw for a failed resolution of a key. A cycle
	 * error, a captive dependency error, and a scope required error keep their
	 * chain unwrapped. A disposal error stays unwrapped only when this
	 * container itself is disposed; otherwise the caller needs the key of the
	 * service that met another disposed container.
	 */
	private resolutionFailure(
		key: string,
		error: unknown,
		registrationKind: RegistrationKind = "single",
	): unknown {
		let passesThrough = false;
		try {
			passesThrough =
				error instanceof CircularDependencyError ||
				error instanceof CaptiveDependencyError ||
				error instanceof ScopeRequiredError ||
				(error instanceof ContainerDisposedError && this.isDisposed);
		} catch {
			// A thrown Proxy can reject instanceof. The error then becomes the cause.
		}
		return passesThrough
			? error
			: new ServiceResolutionError(key, error, registrationKind);
	}
}

/**
 * Waits for a running disposal, or rejects with `signal.reason` when the
 * signal of a later call aborts first. The running disposal goes on.
 */
async function waitUnlessAborted(
	disposal: Promise<void>,
	signal: DisposalSignal,
): Promise<void> {
	const abort = watchAbort(signal);
	try {
		await Promise.race([disposal, abort.aborted]);
	} finally {
		abort.stop();
	}
}
