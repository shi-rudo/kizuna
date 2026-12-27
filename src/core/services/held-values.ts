import { isObjectLike } from "./async-dispose.js";

/** The values that one running creation gave to scopes. @internal */
export type Loans = WeakSet<object>;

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

	/** The values that the caller gave to this scope. It never releases them. */
	private readonly given = new WeakSet<object>();

	/** The own objects that the creation of this scope gave to it. */
	private readonly lent = new WeakSet<object>();

	/** All loans of that creation, also to other scopes. */
	private loans: Loans | undefined;

	constructor(private readonly parent?: HeldValues) {}

	/**
	 * Adds the object values of this new scope to the loans of its creation. A
	 * value that the creation resolved is no loan: it stays with its owner.
	 */
	lend(
		values: Iterable<unknown>,
		creation: { values: ReadonlyMap<unknown, HeldValues>; loans?: Loans },
	): void {
		for (const value of values) {
			const source = creation.values.get(value);
			if (isObjectLike(value) && (!source || source.ownerOf(value) === null)) {
				creation.loans ??= new WeakSet();
				creation.loans.add(value);
				this.lent.add(value);
				this.loans = creation.loans;
			}
		}
	}

	/** True when the creation with these `loans` gave a value to this scope. */
	received(loans?: Loans): boolean {
		return !!loans && this.loans === loans;
	}

	/**
	 * True when a creation with these `loans` gets `value` back from here,
	 * without another owner. The value then stays its own.
	 */
	isLoan(value: unknown, loans?: Loans): boolean | undefined {
		return (
			loans?.has(value as object) &&
			((this.received(loans) && this.lent.has(value as object)) ||
				this.ownerOf(value) === undefined)
		);
	}

	/** Without a registration, the value belongs to another container. */
	hold(value: unknown, registration: object | null | undefined): void {
		if (isObjectLike(value)) {
			this.owners.set(value, registration);
		}
	}

	/** Holds a value that the caller gave to this scope. */
	give(value: unknown, registration: object): void {
		if (isObjectLike(value)) {
			this.given.add(value);
			this.hold(value, registration);
		}
	}

	/**
	 * True while a service of this container has `value` and will clean it up,
	 * so not for a value of the caller or of another container.
	 */
	owns(value: unknown): boolean {
		return !!this.ownerOf(value) && !this.given.has(value as object);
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
