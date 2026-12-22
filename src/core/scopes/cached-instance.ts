import type { DisposalMode, InstanceSource } from "../contracts.js";
import type { ContainerDisposedError } from "../errors.js";
import {
	ignoreUnawaitedFailure,
	invokeAsyncDispose,
	invokeSyncDispose,
	isPromiseLike,
	requireSynchronousDispose,
	selectAsyncCleanup,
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
	whenDeliveredFulfilled,
	whenDependencyFulfilled,
	whenFulfilled,
} from "../services/promise-value.js";
import {
	beginResolution,
	endResolution,
	received,
	resolutions,
	type TakeBack,
} from "../services/resolution-log.js";
import { LifecycleFactory, type ValueFactory } from "./lifecycle-factory.js";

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
			this.renew(source, resolver);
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
			source.creating(resolver, (resolved, held) => {
				const args = source.factoryArguments(resolver);
				// Resolving the arguments can close this lifecycle.
				const factory = this._factory.require();
				this._creating = true;
				try {
					this.create(factory(...args), resolved, held);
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
		resolved: ReadonlySet<unknown>,
		held: HeldValues,
	): void {
		const alias = resolved.has(factoryValue) || held.has(factoryValue);
		// A retry after a rejected alias must not inherit its flag: the
		// cleanup of a late value reads it.
		this._alias = alias;
		const instance = observePromiseRejection(factoryValue, () =>
			this.evict(instance),
		);
		// Once the result is normalized, shutdown during a dependency
		// lookup can safely wait for this Promise in the disposal plan.
		const closedBeforeInspection = this._factory.closedBy !== null;
		if (!alias && isPromiseLike(instance)) {
			// Collect what resolved Promises settle to, without waiting for them:
			// a factory can only return such a value after it settled.
			const settledValues = new Set<unknown>();
			for (const candidate of resolved) {
				if (isPromiseLike(candidate)) {
					whenDependencyFulfilled(candidate, (settled) =>
						settledValues.add(settled),
					);
				}
			}
			// This runs before the cleanup reads the alias flag: the cleanup
			// waits for the same value later.
			whenDeliveredFulfilled(instance, (settled) => {
				this._alias =
					resolved.has(settled) ||
					settledValues.has(settled) ||
					held.has(settled);
				// Only an owned value is held: a lookup of another scope must
				// not turn a value that comes back from a pool into an alias.
				if (!this._alias) {
					held.hold(settled);
				}
			});
		}
		// Reading then on the result or a dependency can close the scope
		// and clear the cache. Decide ownership before storing anything.
		const closedBy = this._factory.closedBy;
		if (closedBy) {
			if (alias) {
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
		if (!alias) {
			held.hold(instance);
		}
	}

	private keep(instance: unknown, isDelivery: boolean): void {
		this._instance = instance;
		this._initialized = true;
		this._deliveries = 0;
		this._unheld = false;
		this._takeBack = isDelivery ? () => this.takeBack(instance) : undefined;
	}

	/**
	 * Until its container closes the lifecycle, a rejected value leaves the
	 * cache. After that the disposal owns it, also while its cleanup waits for
	 * a slot, and reports the rejection.
	 */
	private evict(instance: unknown): void {
		if (!this._factory.closedBy && this._instance === instance) {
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
	private renew<TResolver>(
		source: InstanceSource<TResolver>,
		resolver: TResolver,
	): void {
		const instance = deliverAgain(this._instance, () => this.evict(instance));
		this.keep(instance, true);
		source.hold(resolver, instance);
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
			if (this._initialized && isPromiseLike(this._instance)) {
				await cleanUp(this._instance, start, () => this._alias);
			} else if (this._initialized && !this._alias) {
				const cleanup = this.selectedCleanup();
				if (cleanup) {
					await start(async () => cleanup());
				}
			} else if (this._creating) {
				// The factory runs synchronously, so it has returned after one turn.
				await Promise.resolve();
			}
			if (this._lateValue) {
				await cleanUp(this._lateValue.value, start, () => this._alias);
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
		if (closedBy === "async") {
			// A getter on a dependency can start shutdown after the factory
			// returned. In that case the plan must still await the consumer.
			if (closedBeforeInspection && isPromiseLike(value)) {
				void this.cleanupWhenFulfilled(value, invokeAsyncDispose).catch(
					this._reportUnawaitedFailure,
				);
			} else {
				// The caller gets the error, so no code receives this value.
				observeDiscardedPromise(value);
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
			: invokeSyncDispose(value);
		requireSynchronousDispose(result, this._reportUnawaitedFailure);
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
		return whenFulfilled(value, (settled) =>
			this._alias ? undefined : cleanup(settled),
		);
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

/**
 * Waits for a Promise value, then starts the cleanup hook of the value through
 * `start`.
 */
async function cleanUp(
	value: unknown,
	start: CleanupStart,
	isAlias: () => boolean,
): Promise<void> {
	let settled: unknown;
	try {
		settled = isPromiseLike(value) ? await value : value;
	} catch (error) {
		// The owner of an aliased Promise reports its rejection.
		if (isAlias()) {
			return;
		}
		throw error;
	}
	if (!isAlias()) {
		await start(() => invokeAsyncDispose(settled));
	}
}
