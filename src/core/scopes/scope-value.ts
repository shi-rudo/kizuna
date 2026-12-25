import type { ServiceLifecycle } from "../contracts.js";

/**
 * Holds the value that a scope received for a declared key. The caller of
 * `startScope()` owns the value, so there is nothing to create or clean up.
 *
 * The lifecycle of the root holds no value: the container rejects the key on
 * the root before it reaches this lifecycle.
 *
 * @internal
 */
export class ScopeValueLifecycle implements ServiceLifecycle {
	readonly lifetime = "scoped" as const;
	readonly valueOwnership = "borrowed" as const;

	constructor(private value?: unknown) {}

	getInstance<T>(): T {
		return this.value as T;
	}

	createScope(value?: unknown): ServiceLifecycle {
		return new ScopeValueLifecycle(value);
	}

	/** Drops the value. A closed scope rejects each lookup before it. */
	close(): void {
		this.value = undefined;
	}

	dispose(): void {
		this.close();
	}

	async disposeAsync(): Promise<void> {
		this.close();
	}
}
