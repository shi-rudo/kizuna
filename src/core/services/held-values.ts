/**
 * The object values that the singleton and scoped services of a container
 * hold. A scope also sees the values of its root. A creation that returns a
 * held value is an alias, also after an `await`. A value stays held until the
 * container is gone: only its disposal clears the cache of a lifecycle.
 * @internal
 */
export class HeldValues {
	private readonly values = new WeakSet<object>();

	constructor(private readonly parent?: HeldValues) {}

	hold(value: unknown): void {
		if (
			value !== null &&
			(typeof value === "object" || typeof value === "function")
		) {
			this.values.add(value);
		}
	}

	has(value: unknown): boolean {
		return this.values.has(value as object) || this.parent?.has(value) === true;
	}
}
