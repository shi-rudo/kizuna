import type { ObservedFactoryValue } from "../../api/contracts/types.js";
import { ignoreUnawaitedFailure, isConstructed } from "./async-dispose.js";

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
 * It never throws: a real Promise whose own `then` throws is observed through
 * the intrinsic then, and a value that neither then accepts stays unobserved.
 * @internal
 */
export function whenFulfilled(
	value: unknown,
	onFulfilled: (settled: unknown) => unknown,
): Promise<unknown> {
	try {
		return Promise.resolve(value).then(onFulfilled, ignoreUnawaitedFailure);
	} catch {
		try {
			return Promise.prototype.then.call(
				value,
				onFulfilled,
				ignoreUnawaitedFailure,
			);
		} catch {
			return Promise.resolve(undefined);
		}
	}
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
	if (
		value === null ||
		(typeof value !== "object" && typeof value !== "function") ||
		isConstructed(value)
	) {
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

	return observedPromise.catch((error: unknown) => {
		onRejected();
		throw error;
	}) as ObservedFactoryValue<T>;
}
