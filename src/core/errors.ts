import type { ServiceLifetime } from "./contracts.js";

/**
 * Thrown when resolving a service would recurse into a service that is
 * already being resolved (a dependency cycle at resolve time).
 *
 * The full resolution chain is available via {@link CircularDependencyError.path}
 * and rendered in the message, e.g. `Circular dependency detected: a -> b -> a`.
 */
export class CircularDependencyError extends Error {
	public readonly code = "CIRCULAR_DEPENDENCY" as const;
	/** The resolution chain that closed the cycle, ending with the repeated key. */
	public readonly path: readonly string[];

	constructor(path: readonly string[]) {
		super(`Circular dependency detected: ${path.join(" -> ")}`);
		this.name = "CircularDependencyError";
		this.path = path;
	}
}

/**
 * Thrown when a singleton resolves a scoped service through its resolver.
 * The singleton would keep the scoped value beyond the lifetime of a scope.
 *
 * The resolution chain is available via {@link CaptiveDependencyError.path}.
 * It ends with the scoped key. It holds only that key when the singleton
 * kept its resolver and used it after its own creation.
 */
export class CaptiveDependencyError extends Error {
	public readonly code = "CAPTIVE_DEPENDENCY" as const;
	/**
	 * The resolution chain of the singleton resolver, ending with the key that
	 * has a scoped registration. For a multi-registration key, this key can
	 * also hold services with other lifetimes.
	 */
	public readonly path: readonly string[];

	constructor(path: readonly string[]) {
		super(
			`A singleton cannot resolve '${path[path.length - 1]}', which has a scoped registration (captive dependency): ${path.join(" -> ")}`,
		);
		this.name = "CaptiveDependencyError";
		this.path = path;
	}
}

/**
 * Thrown when the root container resolves a scoped service. A scoped value
 * belongs to one unit of work, such as a request: resolve it from a scope
 * that `startScope()` creates. The build option `rootScopedServices: "allow"`
 * lets the root keep one scoped value for its whole lifetime instead.
 *
 * The chain ends with the scoped key. For a multi-registration key, it ends
 * with that key, and the key can also hold services with other lifetimes.
 */
export class ScopeRequiredError extends Error {
	public readonly code = "SCOPE_REQUIRED" as const;
	/** The resolution chain of the root, ending with the scoped key. */
	public readonly path: readonly string[];

	constructor(path: readonly string[]) {
		super(
			`The root container cannot resolve '${path[path.length - 1]}', which has a scoped registration. Resolve it from a scope: ${path.join(" -> ")}`,
		);
		this.name = "ScopeRequiredError";
		this.path = path;
	}
}

/** The cleanup operation that produced a disposal failure. */
export type DisposalOperation = "dispose" | "disposeAsync";

/** Structured context for one service cleanup failure. */
export interface DisposalFailure {
	readonly serviceKey: string;
	readonly lifetime: ServiceLifetime;
	readonly operation: DisposalOperation;
	readonly error: unknown;
}

/**
 * Reports one or more failures that occurred while services were disposed.
 * The original failures are available through the inherited `errors` property.
 * This error does not represent a domain aggregate.
 */
export class DisposalError extends AggregateError {
	public readonly code = "DISPOSAL_FAILED" as const;
	declare readonly errors: unknown[];
	/** Structured service context for errors raised by container disposal. */
	public readonly failures: readonly DisposalFailure[];

	constructor(
		errors: Iterable<unknown>,
		message = "One or more services failed to dispose",
		failures: readonly DisposalFailure[] = [],
	) {
		super(errors, message);
		this.name = "DisposalError";
		this.failures = Object.freeze([...failures]);
	}
}

/**
 * Kind of registration behind a key: one `register*()` registration or
 * multiple `add*()` registrations.
 */
export type RegistrationKind = "single" | "multi";

/** Thrown when `get()` or `getAll()` receives a key without a registration. */
export class ServiceNotRegisteredError extends Error {
	public readonly code = "SERVICE_NOT_REGISTERED" as const;
	/** The key without a registration. */
	public readonly serviceKey: string;

	constructor(key: string) {
		super(`No service registered for key: ${key}`);
		this.name = "ServiceNotRegisteredError";
		this.serviceKey = key;
	}
}

/**
 * Thrown when `get()` receives a multi-registration key or `getAll()` receives
 * a single registration. The message names the correct method.
 */
export class RegistrationKindError extends Error {
	public readonly code = "REGISTRATION_KIND_MISMATCH" as const;
	/** The key that the wrong method received. */
	public readonly serviceKey: string;
	/** The registration kind that the key actually has. */
	public readonly registrationKind: RegistrationKind;

	constructor(key: string, registrationKind: RegistrationKind) {
		super(
			registrationKind === "multi"
				? `Key '${key}' has multiple registrations. Use getAll('${key}') to resolve them.`
				: `Key '${key}' has a single registration. Use get('${key}') to resolve it.`,
		);
		this.name = "RegistrationKindError";
		this.serviceKey = key;
		this.registrationKind = registrationKind;
	}
}

/** The message of a cause. A cause that refuses it must not replace the error. */
function messageOf(cause: unknown): string {
	try {
		// The message of an Error can be any value.
		return String(cause instanceof Error ? cause.message : cause);
	} catch {
		return "(no message)";
	}
}

/**
 * Thrown when a factory or constructor fails while the container resolves a
 * key. `cause` holds the original error without another wrapper.
 */
export class ServiceResolutionError extends Error {
	public readonly code = "SERVICE_RESOLUTION_FAILED" as const;
	/** The key that failed to resolve. */
	public readonly serviceKey: string;

	constructor(
		key: string,
		cause: unknown,
		registrationKind: RegistrationKind = "single",
	) {
		const subject = registrationKind === "multi" ? "multi-service" : "service";
		super(`Failed to resolve ${subject} ${key}: ${messageOf(cause)}`, {
			cause,
		});
		this.name = "ServiceResolutionError";
		this.serviceKey = key;
	}
}

/** Thrown when code uses a container or scope after its disposal. */
export class ContainerDisposedError extends Error {
	public readonly code = "CONTAINER_DISPOSED" as const;

	constructor(
		message = "Cannot access services from a disposed container",
		options?: ErrorOptions,
	) {
		super(message, options);
		this.name = "ContainerDisposedError";
	}
}

/**
 * Thrown when `dispose()` runs while `disposeAsync()` of the same container
 * still cleans up. The synchronous call cannot wait for that cleanup, so it
 * cannot report it as finished. Await the running `disposeAsync()` call
 * instead. A cleanup hook that calls `dispose()` before its first `await`
 * gets no error. After that `await`, the call fails the disposal: the hook
 * belongs to the running cleanup and needs no disposal call.
 */
export class DisposalInProgressError extends Error {
	public readonly code = "DISPOSAL_IN_PROGRESS" as const;

	constructor() {
		super(
			"Cannot dispose synchronously while disposeAsync() is still running. Await the running disposeAsync() call instead. A cleanup hook of the same container needs no disposal call.",
		);
		this.name = "DisposalInProgressError";
	}
}

/**
 * Thrown when a registration reuses a key. A `register*()` key accepts one
 * registration, and `register*()` and `add*()` cannot share a key.
 */
export class RegistrationConflictError extends Error {
	public readonly code = "REGISTRATION_CONFLICT" as const;
	/** The key that is already registered. */
	public readonly serviceKey: string;
	/** The registration kind that the key already has. */
	public readonly existingKind: RegistrationKind;
	/** The registration kind that the rejected call requested. */
	public readonly requestedKind: RegistrationKind;

	constructor(
		key: string,
		existingKind: RegistrationKind,
		requestedKind: RegistrationKind,
	) {
		super(
			existingKind === "multi"
				? `Key '${key}' is already registered as a multi-service. Cannot mix add*() and register*() for the same key.`
				: requestedKind === "multi"
					? `Key '${key}' is already registered as a single service. Cannot mix register*() and add*() for the same key.`
					: `Service '${key}' is already registered. Use a new builder or a different key.`,
		);
		this.name = "RegistrationConflictError";
		this.serviceKey = key;
		this.existingKind = existingKind;
		this.requestedKind = requestedKind;
	}
}

/** Thrown when code registers a service after `build()`. */
export class BuilderAlreadyBuiltError extends Error {
	public readonly code = "BUILDER_ALREADY_BUILT" as const;

	constructor() {
		super("Cannot modify ContainerBuilder after it has been built");
		this.name = "BuilderAlreadyBuiltError";
	}
}

/**
 * Thrown when a registration key, a dependency key, or a resolution key is
 * not a valid string key. It extends `TypeError`.
 */
export class InvalidServiceKeyError extends TypeError {
	public readonly code = "INVALID_SERVICE_KEY" as const;
	/** The rejected key, which can be a value of any type. */
	public readonly serviceKey: unknown;

	constructor(key: unknown, message: string) {
		super(message);
		this.name = "InvalidServiceKeyError";
		this.serviceKey = key;
	}
}

/**
 * Thrown when a registration has no factory function: the factory is missing
 * or is not a function, a constructor registration has no class, or a key
 * array is followed by more than the factory.
 * TypeScript rejects these calls already; the check protects JavaScript
 * callers and unsafe casts.
 */
export class InvalidRegistrationError extends TypeError {
	public readonly code = "INVALID_REGISTRATION" as const;
	/** The key of the rejected registration. */
	public readonly serviceKey: string;

	constructor(key: string, message: string) {
		super(message);
		this.name = "InvalidRegistrationError";
		this.serviceKey = key;
	}
}

/**
 * `startScope()` or `runInScope()` received values that do not fit the
 * declared scope values. It names every key that does not fit.
 */
export class InvalidScopeValuesError extends TypeError {
	public readonly code = "INVALID_SCOPE_VALUES" as const;
	/** The declared keys without a value. */
	public readonly missing: readonly string[];
	/** The given keys that `declareScopeValue()` did not declare. */
	public readonly unknown: readonly string[];

	/** The keys with a Promise or another thenable. Await it first. */
	public readonly thenable: readonly string[];

	constructor(
		missing: readonly string[],
		unknown: readonly string[],
		thenable: readonly string[],
	) {
		super(
			`Scope values must match the declared keys. Missing: [${missing}]. Not declared: [${unknown}]. Await first: [${thenable}].`,
		);
		this.name = "InvalidScopeValuesError";
		this.missing = missing;
		this.unknown = unknown;
		this.thenable = thenable;
	}
}

/** `include()` received a module that is not a function or did not return its builder. */
export class InvalidModuleError extends TypeError {
	public readonly code = "INVALID_MODULE" as const;

	constructor(message: string) {
		super(message);
		this.name = "InvalidModuleError";
	}
}

/** `build()` received an option value that it does not support. */
export class InvalidBuildOptionsError extends TypeError {
	public readonly code = "INVALID_BUILD_OPTIONS" as const;
	/**
	 * The path of the rejected option, for example `diagnostics.level`. The
	 * value `options` stands for the options object itself.
	 */
	public readonly option: string;
	/** The rejected value. */
	public readonly value: unknown;

	constructor(option: string, value: unknown, message: string) {
		super(message);
		this.name = "InvalidBuildOptionsError";
		this.option = option;
		this.value = value;
	}
}

/** The reason why `borrowSingletonFrom()` rejected a borrow. */
export type SingletonBorrowFailureReason =
	| "INCOMPATIBLE_SOURCE"
	| "INVALID_REFERENCE"
	| "SOURCE_IS_SCOPE"
	| "MULTI_REGISTRATION"
	| "NOT_REGISTERED"
	| "NOT_SINGLETON"
	| "NOT_OWNED";

/** Thrown when `borrowSingletonFrom()` cannot borrow a singleton. */
export class SingletonBorrowError extends Error {
	public readonly code = "SINGLETON_BORROW_FAILED" as const;
	/** The key that the borrower requested. */
	public readonly serviceKey: string;
	/** The reason for the rejection. */
	public readonly reason: SingletonBorrowFailureReason;

	constructor(
		key: string,
		reason: SingletonBorrowFailureReason,
		message: string,
	) {
		super(message);
		this.name = "SingletonBorrowError";
		this.serviceKey = key;
		this.reason = reason;
	}
}
