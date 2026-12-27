import type { Creation, DisposalMode, InstanceSource } from "../contracts.js";
import type { ContainerDisposedError } from "../errors.js";
import {
	continueWithoutWaiting,
	ignoreUnawaitedFailure,
	invokeAsyncDispose,
	invokeSyncDispose,
	isObjectLike,
	isPromiseLike,
	requireSynchronousDispose,
	selectAsyncCleanup,
	sharedByCopies,
	type UnawaitedFailureSink,
} from "../services/async-dispose.js";
import {
	type CleanupStart,
	captureCleanupStart,
} from "../services/disposal-order.js";
import type { HeldValues } from "../services/held-values.js";
import {
	deliverAgain,
	observeDiscardedPromise,
	observePromiseRejection,
	settledValuesOf,
	whenDeliveredFulfilled,
} from "../services/promise-value.js";
import {
	beginResolution,
	endResolution,
	received,
	resolutions,
	type TakeBack,
} from "../services/resolution-log.js";
import { LifecycleFactory, type ValueFactory } from "./lifecycle-factory.js";

/**
 * The Promises whose rejection a running `disposeAsync()` reports. All copies
 * of the package share the set: one copy can borrow a Promise of another.
 */
const reported = sharedByCopies(
	"@shirudo/kizuna.reported.v1",
	() => new WeakSet<object>(),
);

/** Lifetimes that keep one service value per lifecycle instance. */
export type CachingLifetime = "singleton" | "scoped";

/**
 * Creates one service value on the first request and keeps it until disposal.
 *
 * Singleton and scoped lifecycles share this behavior. They differ only in
 * how they create scopes. A rejected factory Promise clears the cached value,
 * so the next request calls the factory again.
 *
 * @internal
 */
export class CachedInstance {
	private readonly _factory: LifecycleFactory;
	private _instance: any;
	private _initialized = false;
	/** How often the value was returned, less the deliveries taken back. */
	private _deliveries = 0;
	/** True when every delivery was taken back, so no code holds the Promise. */
	private _unheld?: boolean;
	/** Set for a cached Promise. A failed resolution calls it. */
	private _takeBack: TakeBack | undefined;
	/** True when the creation resolved the value or its container holds it. */
	private _alias = false;
	/**
	 * True while the Promise of another container can still settle to a value
	 * that this creation lent. The disposal then cleans up as for an own value,
	 * but leaves a rejection to the container that owns the Promise.
	 */
	private _undecided?: boolean;
	/**
	 * The registration of this container that owns the value; none when another
	 * container owns the aliased value.
	 */
	private _owner: object | null | undefined;
	/** The held values of the container that created the value. */
	private _held!: HeldValues;
	/**
	 * The async cleanup of the cached value, selected once, so scheduling and
	 * running the cleanup read each hook property once. Null until selected.
	 */
	private _cleanup: (() => unknown) | undefined | null = null;
	/**
	 * True while the factory runs and its result is inspected, so disposal
	 * can wait for the value even if a getter starts the shutdown. The
	 * call cannot nest: the container that resolves this lifecycle keeps its
	 * key on one resolution stack and rejects a second resolution as a cycle.
	 */
	private _creating = false;
	/**
	 * A value to clean up in the disposal plan after an asynchronous close.
	 * `disposeAsync()` of this lifecycle cleans it up before dependencies are
	 * disposed, so its hook starts like the hook of a cached value.
	 */
	private _lateValue: { readonly value: unknown } | undefined;
	/** Receives the failure of a cleanup that no caller waits for. */
	private _reportUnawaitedFailure: UnawaitedFailureSink =
		ignoreUnawaitedFailure;

	constructor(lifetime: CachingLifetime) {
		this._factory = new LifecycleFactory(lifetime);
	}

	/**
	 * Stops new resolutions. The owning container calls this method before it
	 * starts any cleanup, so a factory that disposes its own container cannot
	 * hand out a value. The first close keeps its mode and its failure sink.
	 */
	public close(
		mode: DisposalMode,
		reportUnawaitedFailure: UnawaitedFailureSink,
	): void {
		if (this._factory.close(mode)) {
			this._reportUnawaitedFailure = reportUnawaitedFailure;
		}
	}

	public get isDisposed(): boolean {
		return this._factory.isDisposed;
	}

	/**
	 * True while the factory runs, while a late value waits for its cleanup, or
	 * while the cached value is a Promise or has a cleanup hook.
	 */
	public get needsCleanup(): boolean {
		return (
			this._creating ||
			this._lateValue !== undefined ||
			(this._initialized &&
				!this._alias &&
				(isPromiseLike(this._instance) || this.selectedCleanup() !== undefined))
		);
	}

	/** Selects the async cleanup of the cached value once. */
	private selectedCleanup(): (() => unknown) | undefined {
		if (this._cleanup === null) {
			try {
				this._cleanup = selectAsyncCleanup(this._instance);
			} catch (error) {
				// The cleanup reports the failure when it runs.
				this._cleanup = () => {
					throw error;
				};
			}
		}
		return this._cleanup;
	}

	public setFactory(factory: ValueFactory): void {
		this._factory.set(factory);
	}

	/**
	 * Returns the factory for the lifecycle of a new scope.
	 * @throws {Error} If this lifecycle is disposed or has no factory
	 */
	public factoryForNewScope(): ValueFactory {
		return this._factory.forNewScope();
	}

	/**
	 * Returns the cached value, or creates it on the first request. It resolves
	 * the factory arguments only when it creates the value.
	 */
	public getInstance<T, TResolver>(
		source: InstanceSource<TResolver>,
		resolver: TResolver,
	): T {
		this._factory.assertOpen();
		if (!this._initialized) {
			this.createFrom(source, resolver);
		} else if (this._unheld) {
			this.renew();
		}

		this._deliveries++;
		if (this._takeBack) {
			received(this._takeBack);
		}
		return this._instance as T;
	}

	/**
	 * Creates the value through `source.creating()`. The closure lives here and
	 * not in `getInstance()`, so a cached value allocates nothing.
	 */
	private createFrom<TResolver>(
		source: InstanceSource<TResolver>,
		resolver: TResolver,
	): void {
		const start = beginResolution();
		let failed = true;
		try {
			source.creating(resolver, (creation, held, aliasOf) => {
				const args = source.factoryArguments(resolver);
				// Resolving the arguments can close this lifecycle.
				const factory = this._factory.require();
				this._creating = true;
				try {
					this.create(
						factory(...args),
						creation,
						held,
						source.observed,
						aliasOf,
					);
				} finally {
					this._creating = false;
				}
			});
			failed = false;
		} finally {
			// A call can overflow the stack, a decrement cannot.
			resolutions.open--;
			endResolution(start, failed, true);
		}
		// A diagnostics listener can close the lifecycle and clear the cache
		// before the caller receives the value.
		const value = this._instance;
		source.valueCreated(resolver, value);
		if (this._factory.closedBy) {
			observeDiscardedPromise(value);
			throw this._factory.disposedError();
		}
	}

	private create(
		factoryValue: unknown,
		// The callback of a pending Promise must not use `values`: it would keep
		// the resolved values in memory.
		{ values: resolved, loans }: Creation,
		held: HeldValues,
		registration: object,
		aliasOf: (registration: object) => void,
	): void {
		this._held = held;
		// Notes who owns a value that the factory returned or its Promise gave.
		// A value that this container or its root ever held stays an alias. They
		// release a value only at their shutdown, and a second cleanup is worse
		// than none. `source` holds the values of the container that resolved the
		// value. If another scope released it since then, this creation received
		// the object again and owns it.
		const isAlias = (value: unknown, source?: HeldValues): boolean => {
			const owner = held.ownerOf(value);
			if (owner && owner !== registration) {
				aliasOf(owner);
			}
			return (
				owner !== undefined || (!!source && source.ownerOf(value) !== null)
			);
		};
		const giver = resolved.get(factoryValue);
		const alias = isAlias(factoryValue, giver);
		// A retry after a rejected alias must not inherit its flag: the
		// cleanup of a late value reads it.
		this._alias = alias;
		this._undecided = false;
		this._owner = alias ? held.localOwnerOf(factoryValue) : registration;
		const instance = this.observe(factoryValue, alias);
		// Once the result is normalized, shutdown during a dependency
		// lookup can safely wait for this Promise in the disposal plan.
		const closedBeforeInspection = this._factory.closedBy !== null;
		if ((!alias || giver?.received(loans)) && isPromiseLike(instance)) {
			this._undecided = alias;
			this._alias = false;
			// Collect what resolved Promises settle to, without waiting for them:
			// a factory can only return such a value after it settled.
			const dependencies: [WeakSet<object>, HeldValues][] = [];
			// The callback lives as long as the Promise stays pending, so it must
			// not keep the resolved values in memory.
			const sources = new WeakMap<object, HeldValues>();
			for (const [dependency, source] of resolved) {
				if (isObjectLike(dependency)) {
					sources.set(dependency, source);
				}
				if (isPromiseLike(dependency)) {
					dependencies.push([settledValuesOf(dependency), source]);
				}
			}
			// This runs before the cleanup reads the alias flag: the cleanup
			// waits for the same value later.
			void whenDeliveredFulfilled(instance, (settled) => {
				this._undecided = false;
				// A lent value has no owner in its scope, so it stays with this
				// creation. Each other value of the scope is an alias, also after
				// the scope released it.
				const known = sources.get(settled as object);
				this._alias =
					isAlias(settled, known) ||
					// After the known source released the value, only a new owner counts.
					dependencies.some(
						([values, source]) =>
							values.has(settled as object) &&
							(known
								? source.owns(settled)
								: source.ownerOf(settled) !== null) &&
							!source.isLoan(settled, loans),
					) ||
					(alias && !(giver as HeldValues).isLoan(settled, loans));
				// Only an owned value is held: a lookup of another scope must
				// not turn a value that comes back from a pool into an alias.
				if (!this._alias) {
					held.hold(settled, registration);
				}
			});
		}
		// Held also after a close: a running factory can return the same object.
		// An alias holds its own Promise for the owner, so an alias of it finds
		// the owner too.
		held.hold(instance, this._owner);
		// Reading then on the result or a dependency can close the scope
		// and clear the cache. Decide ownership before storing anything.
		const closedBy = this._factory.closedBy;
		if (closedBy) {
			if (this._alias) {
				observeDiscardedPromise(instance);
				throw this._factory.disposedError();
			}
			throw this.discardValueCreatedAfterClose(
				instance,
				closedBy,
				closedBeforeInspection,
			);
		}
		this.keep(instance, instance !== factoryValue);
	}

	/**
	 * Makes a rejection of a Promise clear the cache. A method of its own, so
	 * that the callback does not keep the resolved values of `create()`.
	 */
	private observe(value: unknown, alias: boolean): unknown {
		const instance = observePromiseRejection(value, () =>
			this.rejected(instance, alias, value),
		);
		return instance;
	}

	private keep(instance: unknown, isDelivery: boolean): void {
		this._instance = instance;
		this._initialized = true;
		this._deliveries = 0;
		this._unheld = false;
		this._takeBack = isDelivery ? () => this.takeBack(instance) : undefined;
	}

	/**
	 * Runs before `instance` rejects. Until its container closes the lifecycle,
	 * a rejected value leaves the cache. After `disposeAsync()` started, that
	 * disposal reports the rejection, also while the cleanup waits for a slot.
	 * The runtime then must not report it again, neither for this Promise nor
	 * for an alias of it, in whichever container. `source` is the Promise that
	 * an alias passes on. It rejects first.
	 */
	private rejected(instance: unknown, alias: boolean, source: unknown): void {
		const { closedBy } = this._factory;
		if (alias ? reported.has(source as object) : closedBy === "async") {
			reported.add(instance as object);
			observeDiscardedPromise(instance);
		}
		if (!closedBy && this._instance === instance) {
			this._instance = undefined;
			this._initialized = false;
		}
	}

	/** Handles the Promise once no code holds it, so it ends no process. */
	private takeBack(instance: unknown): void {
		// Only the current value has deliveries left: renew() waits for none,
		// and a rejection leaves the cache only after the resolution.
		if (--this._deliveries === 0) {
			observeDiscardedPromise(instance);
			this._unheld = true;
		}
	}

	/** A new Promise, so that an ignored rejection is visible again. */
	private renew(): void {
		const source = this._instance;
		// The source rejects first and knows whether a disposal reports it.
		const instance = deliverAgain(source, () =>
			this.rejected(instance, true, source),
		);
		this.keep(instance, true);
		this._held.hold(instance, this._owner);
	}

	/**
	 * Invokes the synchronous cleanup hook of a created value. The lifecycle
	 * stays disposed when the hook throws.
	 */
	public dispose(): void {
		if (this._factory.isDisposed) {
			return;
		}
		this._factory.dispose("sync");

		try {
			if (this._initialized && !this._alias) {
				this.disposeSyncValue(this._instance);
			}
		} finally {
			this.clear();
		}
	}

	/**
	 * Awaits the cleanup hook of a created value. For a Promise value, it waits
	 * for the value and invokes that value's cleanup hook. If the factory of
	 * this lifecycle is still running, it first lets the factory return and
	 * then cleans up that late value. Each hook starts through the cleanup
	 * start of this call, also after a wait.
	 */
	public async disposeAsync(): Promise<void> {
		if (this._factory.isDisposed) {
			return;
		}
		this._factory.dispose("async");
		const start = captureCleanupStart();

		try {
			// A value whose then getter throws here counts as a plain value, so
			// what a Promise with such a getter settles to gets no cleanup.
			// The owner of an aliased value cleans it and reports its rejection.
			if (this._initialized && !this._alias) {
				const isPromise = isPromiseLike(this._instance);
				const cleanup = !isPromise && this.selectedCleanup();
				if (isPromise) {
					await this.cleanUp(this._instance, start);
				} else if (cleanup) {
					await start(async () => this.releasing(this._instance, cleanup));
				}
			} else if (this._creating) {
				// The factory runs synchronously, so it has returned after one turn.
				await Promise.resolve();
			}
			if (this._lateValue) {
				await this.cleanUp(this._lateValue.value, start);
			}
		} finally {
			this.clear();
		}
	}

	/**
	 * Cleans up a value that the factory returned after the lifecycle closed,
	 * and returns the error for the resolution.
	 *
	 * After `dispose()`, the value runs its synchronous cleanup, and a failure
	 * becomes the cause. After `disposeAsync()`, `disposeAsync()` of this
	 * lifecycle runs the asynchronous cleanup of the value before its
	 * dependencies are disposed. When shutdown already started before the
	 * factory result was normalized, the Promise itself may be waiting for
	 * disposal. Only that case needs cleanup without a waiter.
	 */
	private discardValueCreatedAfterClose(
		value: unknown,
		closedBy: DisposalMode,
		closedBeforeInspection: boolean,
	): ContainerDisposedError {
		// The caller gets the error, so no code receives this value.
		observeDiscardedPromise(value);
		if (closedBy === "async") {
			// A getter on a dependency can start shutdown after the factory
			// returned. In that case the plan must still await the consumer.
			if (closedBeforeInspection && isPromiseLike(value)) {
				void this.cleanupWhenFulfilled(value, invokeAsyncDispose).catch(
					this._reportUnawaitedFailure,
				);
			} else {
				this._lateValue = { value };
			}
			return this._factory.disposedError();
		}

		try {
			this.disposeSyncValue(value);
		} catch (error) {
			return this._factory.disposedError({ cause: error });
		}
		return this._factory.disposedError();
	}

	private disposeSyncValue(value: unknown): void {
		const result = isPromiseLike(value)
			? this.cleanupWhenFulfilled(value, invokeSyncDispose)
			: this.releasing(value, invokeSyncDispose);
		if (this._undecided) {
			continueWithoutWaiting(result, this._reportUnawaitedFailure);
		} else {
			requireSynchronousDispose(result, this._reportUnawaitedFailure);
		}
	}

	/**
	 * Ownership can become known only when the Promise settles, even after
	 * sync disposal cleared the cache. The alias observer runs first.
	 * A rejected value has no cleanup. Only a hook failure reaches the sink.
	 */
	private cleanupWhenFulfilled(
		value: PromiseLike<unknown>,
		cleanup: (settled: unknown) => unknown,
	): Promise<unknown> {
		// A lent value stays held: another container that has the same Promise
		// would take a released value for its own.
		const isLent = this._undecided;
		return whenDeliveredFulfilled(value, (settled) => {
			if (!this._alias) {
				return isLent ? cleanup(settled) : this.releasing(settled, cleanup);
			}
		});
	}

	/** Runs the cleanup of a value that this lifecycle owns no longer. */
	private releasing<T>(value: unknown, cleanup: (value: unknown) => T): T {
		this._held.release(value);
		return cleanup(value);
	}

	/**
	 * Waits for a Promise value, then starts the cleanup hook of the value
	 * through `start`.
	 */
	private async cleanUp(value: unknown, start: CleanupStart): Promise<void> {
		if (this._undecided) {
			await this.cleanupWhenFulfilled(value as PromiseLike<unknown>, (lent) =>
				start(() => invokeAsyncDispose(lent)),
			);
			return;
		}
		const settled = isPromiseLike(value) ? await value : value;
		if (!this._alias) {
			await start(() => this.releasing(settled, invokeAsyncDispose));
		}
	}

	private clear(): void {
		this._instance = undefined;
		this._initialized = false;
		this._alias = false;
		this._cleanup = null;
		this._lateValue = undefined;
		this._takeBack = undefined;
	}
}
