import { isObjectLike } from "./async-dispose.js";

/**
 * The object values that the singleton and scoped services of a container
 * hold, with the key of their registration. A scope also sees the values of
 * its root. A creation that returns a held value is an alias, also after an
 * `await`. When the owner starts the cleanup of a value, it releases the
 * value: an object that a pool hands out again has a new owner.
 * @internal
 */
export class HeldValues {
	/** The key of the owner, or null after the release. */
	private readonly owners = new WeakMap<object, string | null>();

	constructor(private readonly parent?: HeldValues) {}

	hold(value: unknown, key: string): void {
		if (isObjectLike(value)) {
			this.owners.set(value, key);
		}
	}

	release(value: unknown): void {
		if (isObjectLike(value)) {
			this.owners.set(value, null);
		}
	}

	/**
	 * The key of the registration that holds `value`, null when it is released,
	 * or undefined when this container never held it.
	 */
	ownerOf(value: unknown): string | null | undefined {
		const owner = this.owners.get(value as object);
		return owner === undefined ? this.parent?.ownerOf(value) : owner;
	}
}
