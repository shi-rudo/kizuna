import { isObjectLike } from "./async-dispose.js";

/** The values that each running creation gave to a scope, by the creation. */
const loans = new WeakMap<object, WeakSet<object>>();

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

	/** The creation that started this scope and gave it its values. */
	private lender: object | undefined;

	constructor(private readonly parent?: HeldValues) {}

	/** Records the values that the creation `lender` gives to this new scope. */
	lend(values: Iterable<unknown>, lender: object): void {
		this.lender = lender;
		const lent = loans.get(lender) ?? new WeakSet();
		loans.set(lender, lent);
		for (const value of values) {
			if (isObjectLike(value)) {
				lent.add(value);
			}
		}
	}

	/**
	 * True when the creation `lender` gave `value` to a scope and gets it back
	 * from here, without another owner. The value then stays its own.
	 */
	isLoanOf(lender: object | undefined, value: unknown): boolean {
		return (
			loans.get(lender as object)?.has(value as object) === true &&
			(this.lender === lender || this.ownerOf(value) === undefined)
		);
	}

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
