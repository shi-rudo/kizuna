import type {
	BorrowedSingletonReference,
	ServiceLifecycle,
} from "../contracts.js";

/**
 * Resolves a singleton from another container without owning its value.
 * The source container remains responsible for service cleanup.
 */
export class BorrowedSingletonLifecycle implements ServiceLifecycle {
	readonly lifetime = "singleton" as const;
	readonly valueOwnership = "borrowed" as const;
	private reference: BorrowedSingletonReference | null;

	constructor(reference: BorrowedSingletonReference) {
		this.reference = reference;
	}

	/**
	 * Resolves the singleton from its source. A borrower that started its
	 * disposal, and each scope of it, rejects the resolution before it reaches
	 * this lifecycle, so the reference is always set here.
	 */
	getInstance<T>(): T {
		return (this.reference as BorrowedSingletonReference).resolve() as T;
	}

	createScope(): ServiceLifecycle {
		return this;
	}

	/**
	 * Stops new resolutions before the borrower starts its cleanup. The source
	 * container still owns the value, so there is nothing to clean up here.
	 */
	close(): void {
		this.reference = null;
	}

	/** The borrower closed this lifecycle before its cleanup started. */
	dispose(): void {}

	/** The borrower closed this lifecycle before its cleanup started. */
	async disposeAsync(): Promise<void> {}
}
