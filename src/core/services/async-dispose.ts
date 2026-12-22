/**
 * Invokes a service instance's synchronous dispose hook if present.
 *
 * Prefers `[Symbol.dispose]` (TC39 explicit-resource-management) over a plain
 * `dispose()` method over `[Symbol.asyncDispose]` (last resort — invoked
 * fire-and-forget since a sync path cannot await it). Exactly one hook is
 * invoked.
 *
 * Returns the hook's result so callers can attach a rejection handler when a
 * Promise is returned. Errors are propagated; callers decide whether to
 * swallow or log them.
 *
 * @internal
 */
export function invokeSyncDispose(instance: unknown): unknown {
	if (!isObjectLike(instance)) {
		return undefined;
	}

	const obj = instance as Record<PropertyKey, unknown>;

	const syncDisposeSymbolFn = obj[Symbol.dispose];
	if (typeof syncDisposeSymbolFn === "function") {
		return (syncDisposeSymbolFn as () => unknown).call(instance);
	}

	const disposeFn = obj.dispose;
	if (typeof disposeFn === "function") {
		return (disposeFn as () => unknown).call(instance);
	}

	const asyncDisposeFn = obj[Symbol.asyncDispose];
	if (typeof asyncDisposeFn === "function") {
		return (asyncDisposeFn as () => unknown).call(instance);
	}

	return undefined;
}

/** Receives the failure of a cleanup that no caller waits for. @internal */
export type UnawaitedFailureSink = (error: unknown) => void;

/** Drops an unawaited cleanup failure. @internal */
export const ignoreUnawaitedFailure: UnawaitedFailureSink = () => undefined;

/**
 * Lets an asynchronous cleanup result run without waiting for it. Its
 * rejection goes to `onRejected`, so it never becomes an unhandled rejection.
 *
 * @returns True if the result was asynchronous
 * @internal
 */
function continueWithoutWaiting(
	result: unknown,
	onRejected: UnawaitedFailureSink,
): boolean {
	if (isPromiseLike(result)) {
		void Promise.resolve(result).catch(onRejected);
		return true;
	}
	return false;
}

/**
 * Reports cleanup that a synchronous disposal call cannot wait for.
 *
 * The caller receives a synchronous error and can use `disposeAsync()` for
 * future containers. A later rejection of that cleanup goes to `onRejected`.
 *
 * @internal
 */
export function requireSynchronousDispose(
	result: unknown,
	onRejected: UnawaitedFailureSink,
): void {
	if (continueWithoutWaiting(result, onRejected)) {
		throw new TypeError(
			"dispose() started asynchronous cleanup but cannot wait for it. Use disposeAsync() instead of dispose() for containers with asynchronous cleanup.",
		);
	}
}

/**
 * Invokes a service instance's async dispose hook if present.
 *
 * The caller waits for a Promise value first: this function treats a Promise
 * like a value without a hook. It prefers `[Symbol.asyncDispose]` over `[Symbol.dispose]`
 * and `dispose()`.
 *
 * Errors propagate to the caller.
 *
 * @internal
 */
export async function invokeAsyncDispose(instance: unknown): Promise<void> {
	const cleanup = selectAsyncCleanup(instance);
	if (cleanup) {
		await cleanup();
	}
}

/**
 * Returns the async cleanup of `instance`: its `[Symbol.asyncDispose]`, its
 * `[Symbol.dispose]` or its `dispose()`, bound to it, or undefined without a
 * hook. It reads each hook property at most once, so a caller can select the
 * cleanup once and use it to schedule and to run the cleanup. A throwing
 * property propagates.
 *
 * @internal
 */
export function selectAsyncCleanup(
	instance: unknown,
): (() => unknown) | undefined {
	if (!isObjectLike(instance)) {
		return undefined;
	}
	const obj = instance as Record<PropertyKey, unknown>;
	const asyncHook = obj[Symbol.asyncDispose];
	if (typeof asyncHook === "function") {
		return () => asyncHook.call(instance);
	}
	for (const key of [Symbol.dispose, "dispose"]) {
		const hook = obj[key];
		if (typeof hook === "function") {
			// A sync hook counts as async only when it returns a Promise.
			return () => {
				const result = hook.call(instance);
				return isPromiseLike(result) ? result : undefined;
			};
		}
	}
	return undefined;
}

/**
 * Returns true for a value with a cleanup hook that a disposal API would
 * invoke. The check does not wait for a Promise, so a Promise value counts as
 * a value without a hook. A hook getter that throws counts as no hook, so the
 * check never throws.
 *
 * @internal
 */
export function hasCleanupHook(value: unknown): boolean {
	if (!isObjectLike(value)) {
		return false;
	}
	const obj = value as Record<PropertyKey, unknown>;
	let hooked = false;
	try {
		hooked =
			typeof obj[Symbol.asyncDispose] === "function" ||
			typeof obj[Symbol.dispose] === "function" ||
			typeof obj.dispose === "function";
	} catch {
		// A throwing hook getter counts as no hook.
	}
	return hooked;
}

/**
 * The instances that a registered class constructed. Such an instance is a
 * plain value, also when its class has a `then` method, for example a lazy
 * query. All copies of the package share the set, as they share borrowing.
 */
const constructed = sharedByCopies(
	"@shirudo/kizuna.constructed.v1",
	() => new WeakSet<object>(),
);

/** A value that all copies of the package share through `globalThis`. */
export function sharedByCopies<T>(name: string, create: () => T): T {
	const key = Symbol.for(name);
	const global = globalThis as { [id: symbol]: unknown };
	try {
		global[key] ??= create();
		return global[key] as T;
	} catch {
		// A frozen globalThis: this copy keeps its own value.
		return create();
	}
}

/**
 * Marks an instance of `type`. A constructor can return another object, for
 * example a Promise; that value keeps its own handling.
 * @internal
 */
export function markConstructed<T>(instance: T, type: Function): T {
	if (instance instanceof type && !(instance instanceof Promise)) {
		constructed.add(instance as object);
	}
	return instance;
}

/** True for an instance that a registered class constructed. @internal */
export function isConstructed(value: object): boolean {
	return constructed.has(value);
}

/**
 * Returns true for a value with a callable `then`. A `then` getter that throws
 * makes the value a plain value, as in `observePromiseRejection()`. So does
 * an instance that a registered class constructed.
 *
 * @internal
 */
export function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
	if (!isObjectLike(value) || isConstructed(value)) {
		return false;
	}
	let then: unknown;
	try {
		then = (value as PromiseLike<unknown>).then;
	} catch {
		// A throwing then getter leaves then undefined: the value is a plain value.
	}
	return typeof then === "function";
}

/**
 * True for an object or a function. Only such a value has its own hooks or
 * its own `then`: a primitive reads them from a shared prototype, and
 * `null` and `undefined` have none.
 */
function isObjectLike(value: unknown): value is object {
	return (
		value !== null && (typeof value === "object" || typeof value === "function")
	);
}
