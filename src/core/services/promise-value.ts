import type { ObservedFactoryValue } from "../../api/contracts/types.js";
import {
	ignoreUnawaitedFailure,
	isConstructed,
	isObjectLike,
	isPromiseLike,
	sharedByCopies,
} from "./async-dispose.js";
import { received } from "./resolution-log.js";

/**
 * Records a transient Promise, so that a failed resolution observes it. A
 * cached Promise that a transient passes on is recorded as such already.
 * @internal
 */
export function receivedTransient(value: unknown): void {
	if (
		!isObjectLike(value) ||
		isConstructed(value) ||
		sources.has(value) ||
		!looksLikePromise(value)
	) {
		return;
	}
	received(() => observeDiscardedPromise(value));
}

/** True for a thenable that is no Promise: its `then` can start work. @internal */
export function isLazyThenable(value: unknown): boolean {
	return isPromiseLike(value) && !looksLikePromise(value);
}

/** A value that resists the inspection counts as no Promise. */
function looksLikePromise(value: object): boolean {
	try {
		// A Promise of another realm fails instanceof.
		return (
			value instanceof Promise ||
			Object.getPrototypeOf(value)?.[Symbol.toStringTag] === "Promise"
		);
	} catch {
		return false;
	}
}

/**
 * A failed resolution leaves no caller to handle this Promise. Observe it
 * without waiting for it or taking ownership of the value. The intrinsic
 * then accepts Promises from other realms and never starts a lazy thenable.
 * @internal
 */
export function observeDiscardedPromise(value: unknown): void {
	try {
		void Promise.prototype.then.call(
			value,
			ignoreUnawaitedFailure,
			ignoreUnawaitedFailure,
		);
	} catch {
		// A non-Promise has no rejection to observe.
	}
}

/**
 * Runs `onFulfilled` with what `value` settles to and ignores a rejection.
 * It reads the value with `await`, as the cleanup does, so both see the same
 * value, also when a Promise has its own `then`.
 * @internal
 */
export async function whenFulfilled(
	value: unknown,
	onFulfilled: (settled: unknown) => unknown,
): Promise<unknown> {
	let settled: unknown;
	try {
		settled = await value;
	} catch {
		return;
	}
	return onFulfilled(settled);
}

/**
 * The internal Promise behind each Promise that Kizuna delivered. All copies of
 * the package share the map: one copy can borrow a Promise of another.
 */
const sources = sharedByCopies(
	"@shirudo/kizuna.deliveries.v1",
	() => new WeakMap<object, Promise<unknown>>(),
);

/**
 * Runs `onFulfilled` with what `value` settles to, as `whenFulfilled()` does.
 * A Promise that `observePromiseRejection()` returned gets no new handler, so
 * that an ignored rejection of it stays visible to the runtime.
 * @internal
 */
export function whenDeliveredFulfilled(
	value: unknown,
	onFulfilled: (settled: unknown) => unknown,
): Promise<unknown> {
	return whenFulfilled(sources.get(value as object) ?? value, onFulfilled);
}

/**
 * Runs `onFulfilled` with each value that a consumer can read from a
 * dependency. `await` skips the own `then` of a Promise, but returning the
 * Promise from an async function or `Promise.all()` calls it.
 * @internal
 */
export function whenDependencyFulfilled(
	value: unknown,
	onFulfilled: (settled: unknown) => unknown,
): void {
	void whenDeliveredFulfilled(value, onFulfilled);
	try {
		if (
			// await calls the own then of a subclass, and of any other thenable.
			(value as Promise<unknown>).constructor === Promise &&
			!sources.has(value as object) &&
			(value as Promise<unknown>).then !== Promise.prototype.then
		) {
			(value as Promise<unknown>).then(onFulfilled, ignoreUnawaitedFailure);
		}
	} catch {
		// A then that throws gives consumers no value.
	}
}

const settledValues = new WeakMap<object, WeakSet<object>>();

/**
 * The objects that a dependency Promise settled to, none while it is pending.
 * All creations share one observer: a Promise that stays pending must not keep
 * the values of each scope that resolved it. The set does not keep them either:
 * a creation can wait for another Promise that stays pending.
 * @internal
 */
export function settledValuesOf(
	dependency: PromiseLike<unknown>,
): WeakSet<object> {
	let values = settledValues.get(dependency);
	if (!values) {
		const settled = new WeakSet<object>();
		values = settled;
		settledValues.set(dependency, settled);
		whenDependencyFulfilled(dependency, (value) => {
			if (isObjectLike(value)) {
				settled.add(value);
			}
		});
	}
	return values;
}

function deliver(
	source: Promise<unknown>,
	onRejected: () => void,
): Promise<unknown> {
	const delivered = source.catch((error: unknown) => {
		onRejected();
		throw error;
	});
	sources.set(delivered, source);
	return delivered;
}

/**
 * Returns a new Promise for the value of one that was delivered before.
 * @internal
 */
export function deliverAgain(
	delivered: unknown,
	onRejected: () => void,
): unknown {
	return deliver(
		sources.get(delivered as object) as Promise<unknown>,
		onRejected,
	);
}

/**
 * Returns a Promise-like service value that runs a callback before it rejects.
 *
 * Reads `then` once and invokes it asynchronously. Non-Promise values remain
 * unchanged.
 *
 * @internal
 */
export function observePromiseRejection<T>(
	value: T,
	onRejected: () => void,
): ObservedFactoryValue<T> {
	if (!isObjectLike(value) || isConstructed(value)) {
		return value as ObservedFactoryValue<T>;
	}

	let then: unknown;
	try {
		then = Reflect.get(value, "then");
	} catch {
		return value as ObservedFactoryValue<T>;
	}
	if (typeof then !== "function") {
		return value as ObservedFactoryValue<T>;
	}

	const observedPromise = new Promise<Awaited<T>>((resolve, reject) => {
		queueMicrotask(() => {
			try {
				Reflect.apply(then, value, [resolve, reject]);
			} catch (error) {
				reject(error);
			}
		});
	});

	return deliver(observedPromise, onRejected) as ObservedFactoryValue<T>;
}
