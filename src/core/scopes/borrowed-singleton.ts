import type {
	BorrowedSingletonReference,
	InstanceSource,
	ServiceLifecycle,
} from "../contracts.js";
import { isPromiseLike } from "../services/async-dispose.js";
import { whenDependencyFulfilled } from "../services/promise-value.js";

/**
 * Resolves a singleton from another container without owning its value.
 * The source container remains responsible for service cleanup.
 */
export class BorrowedSingletonLifecycle implements ServiceLifecycle {
	readonly lifetime = "singleton" as const;
	readonly valueOwnership = "borrowed" as const;
	private reference: BorrowedSingletonReference | null;
	/** The last value that the borrower holds. A retry in the source gives a new one. */
	private held: unknown;

	constructor(reference: BorrowedSingletonReference) {
		this.reference = reference;
	}

	/**
	 * Resolves the singleton from its source. A borrower that started its
	 * disposal, and each scope of it, rejects the resolution before it reaches
	 * this lifecycle, so the reference is always set here.
	 */
	getInstance<T, TResolver>(
		source: InstanceSource<TResolver>,
		resolver: TResolver,
	): T {
		const value = (this.reference as BorrowedSingletonReference).resolve();
		if (value !== this.held) {
			this.held = value;
			if (isPromiseLike(value)) {
				// What a borrowed Promise settles to is the source's value too.
				whenDependencyFulfilled(value, (settled) =>
					source.hold(resolver, settled),
				);
			} else {
				source.hold(resolver, value);
			}
		}
		return value as T;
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

	// The borrower closes each lifecycle before it disposes any of them.
	dispose(): void {}
	async disposeAsync(): Promise<void> {}
}
