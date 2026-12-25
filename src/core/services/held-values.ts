import { isObjectLike } from "./async-dispose.js";

/**
 * The object values that the singleton and scoped services of a container
 * hold, with the identity of their registration. A scope also sees the values of
 * its root. A creation that returns a held value is an alias, also after an
 * `await`. When the owner starts the cleanup of a value, it releases the
 * value: an object that a pool hands out again has a new owner.
 * @internal
 */
export class HeldValues {
	/** The registration of the owner, or null after the release. */
	private readonly owners = new WeakMap<object, object | null | undefined>();

	constructor(private readonly parent?: HeldValues) {}

	/** Without a registration, the value belongs to another container. */
	hold(value: unknown, registration: object | null | undefined): void {
		if (isObjectLike(value)) {
			this.owners.set(value, registration);
		}
	}

	release(value: unknown): void {
		this.hold(value, null);
	}

	/** As `ownerOf()`, but only for this container and not for its root. */
	localOwnerOf(value: unknown): object | null | undefined {
		return this.owners.get(value as object);
	}

	/**
	 * The registration that holds `value`, null when it is released,
	 * or undefined when this container never held it.
	 */
	ownerOf(value: unknown): object | null | undefined {
		const owner = this.localOwnerOf(value);
		return owner === undefined ? this.parent?.ownerOf(value) : owner;
	}
}
