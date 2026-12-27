import type {
	DisposalMode,
	ServiceLifetime,
	ValidationMode,
} from "./contracts.js";
import type { DisposalOperation } from "./errors.js";
import {
	hasCleanupHook,
	ignoreUnawaitedFailure,
	isPromiseLike,
	type UnawaitedFailureSink,
} from "./services/async-dispose.js";

/** The diagnostic levels, from the most to the least severe. */
export const diagnosticLevels = ["error", "warn", "debug"] as const;

/**
 * Severity of a diagnostic event. The names match common logger methods, so a
 * listener can call `logger[level](fields, message)` with the parts of the event.
 */
export type DiagnosticLevel = (typeof diagnosticLevels)[number];

/** The container that reports an event: a root container or one of its scopes. */
export type DiagnosticContainerKind = "root" | "scope";

interface DiagnosticEventBase<
	TCode extends string,
	TLevel extends DiagnosticLevel,
> {
	readonly code: TCode;
	readonly level: TLevel;
	readonly message: string;
}

/** A cleanup failed, and no caller received the error. */
export interface UnawaitedCleanupFailedEvent
	extends DiagnosticEventBase<"UNAWAITED_CLEANUP_FAILED", "error"> {
	readonly serviceKey: string;
	readonly lifetime: ServiceLifetime;
	readonly operation: DisposalOperation;
	readonly error: unknown;
}

/** `build()` created a root container. */
export interface ContainerBuiltEvent
	extends DiagnosticEventBase<"CONTAINER_BUILT", "debug"> {
	readonly keyCount: number;
	readonly registrationCount: number;
	readonly validation: ValidationMode;
}

/** `startScope()` created a scope. */
export interface ScopeStartedEvent
	extends DiagnosticEventBase<"SCOPE_STARTED", "debug"> {}

/** A root container or a scope finished its disposal. */
export interface ContainerDisposedEvent
	extends DiagnosticEventBase<"CONTAINER_DISPOSED", "debug"> {
	readonly container: DiagnosticContainerKind;
	readonly mode: DisposalMode;
	readonly failureCount: number;
}

/** A lifecycle created a service value. A cache hit reports nothing. */
export interface ServiceCreatedEvent
	extends DiagnosticEventBase<"SERVICE_CREATED", "debug"> {
	readonly serviceKey: string;
	readonly lifetime: ServiceLifetime;
	/**
	 * The container that resolved the value. A singleton always reports
	 * `root`, also when a scope asks for it first: the root creates and owns it.
	 */
	readonly container: DiagnosticContainerKind;
	/** The resolution chain of the container that resolved the value. */
	readonly path: readonly string[];
}

/**
 * A transient registration created a value with a cleanup hook. Kizuna does
 * not track transient values, so it never invokes that hook. A root container
 * and its scopes report each key once.
 */
export interface DisposableTransientEvent
	extends DiagnosticEventBase<"DISPOSABLE_TRANSIENT", "warn"> {
	readonly serviceKey: string;
	/** The container that resolved the first such value. */
	readonly container: DiagnosticContainerKind;
	/** The resolution chain of the container that resolved the first such value. */
	readonly path: readonly string[];
}

/**
 * A creation resolved a key with a lookup of its own, while its registration
 * does not declare that key. Validation sees only declared keys, so it cannot
 * check this dependency. A root container and its scopes report each
 * registration and key once, after a creation returned its value.
 */
export interface UndeclaredDependencyEvent
	extends DiagnosticEventBase<"UNDECLARED_DEPENDENCY", "warn"> {
	readonly serviceKey: string;
	readonly lifetime: ServiceLifetime;
	/** The key that the creation resolved. */
	readonly dependencyKey: string;
}

/**
 * An event that Kizuna reports to a diagnostics listener. The union is open:
 * later versions can add codes, so a listener ignores codes it does not know.
 */
export type DiagnosticEvent =
	| UnawaitedCleanupFailedEvent
	| ContainerBuiltEvent
	| ScopeStartedEvent
	| ContainerDisposedEvent
	| ServiceCreatedEvent
	| DisposableTransientEvent
	| UndeclaredDependencyEvent;

/** Receives diagnostic events. Kizuna never writes events to the console. */
export type DiagnosticListener = (event: DiagnosticEvent) => void;

/** Receives an error that the diagnostics listener threw, with its event. */
export type DiagnosticListenerErrorHandler = (
	error: unknown,
	event: DiagnosticEvent,
) => void;

/** The service that an event describes. @internal */
export interface DiagnosticSubject {
	getName(): string;
	getLifetime(): ServiceLifetime;
}

/**
 * Receives what happened inside Kizuna. Only the reporter builds events and
 * applies the level.
 *
 * @internal
 */
export interface DiagnosticsReporter {
	containerBuilt(
		keyCount: number,
		registrationCount: number,
		validation: ValidationMode,
	): void;
	scopeStarted(): void;
	containerDisposed(
		container: DiagnosticContainerKind,
		mode: DisposalMode,
		failureCount: number,
	): void;
	serviceCreated(
		service: DiagnosticSubject,
		container: DiagnosticContainerKind,
		/** `path` is a copy, so read it only for an event. */
		resolution: { readonly path: readonly string[] },
		value: unknown,
	): void;
	/**
	 * A creation of `service` resolved a key that it does not declare. Absent
	 * when nothing receives the event, so the catalog can skip the work.
	 */
	readonly undeclaredDependency?: (
		service: DiagnosticSubject,
		dependencyKey: string,
	) => void;
	/**
	 * Returns the sink for cleanup failures of one service that no caller
	 * receives. A silent reporter returns a shared sink that ignores them.
	 */
	unawaitedFailureSink(
		serviceKey: string,
		lifetime: ServiceLifetime,
		operation: DisposalOperation,
	): UnawaitedFailureSink;
}

/**
 * Reports nothing. Used when `build()` receives no diagnostics option. The
 * pure annotation lets a consumer bundle drop it when nothing uses it.
 * @internal
 */
export const silentDiagnostics: DiagnosticsReporter =
	/* @__PURE__ */ Object.freeze({
		containerBuilt() {},
		scopeStarted() {},
		containerDisposed() {},
		serviceCreated() {},
		unawaitedFailureSink: () => ignoreUnawaitedFailure,
	});

/**
 * Creates a reporter that passes events at or above `level` to `listener`. A
 * listener error cannot change the result of a Kizuna operation, and it cannot
 * end the process: diagnostics must not make the application unavailable. A
 * thrown error and the rejection of a returned Promise go to
 * `onListenerError`. Without it, and when `onListenerError` fails as well,
 * Kizuna discards the error.
 *
 * @internal
 */
export function createDiagnosticsReporter(
	listener: DiagnosticListener,
	level: DiagnosticLevel,
	onListenerError?: DiagnosticListenerErrorHandler,
): DiagnosticsReporter {
	const warnEnabled = level !== "error";
	const debugEnabled = level === "debug";
	/** Keys that already reported DISPOSABLE_TRANSIENT. Scopes share them. */
	const disposableTransientKeys = new Set<string>();
	const reportListenerError = (
		error: unknown,
		event: DiagnosticEvent,
	): void => {
		try {
			const result: unknown = onListenerError?.(error, event);
			if (isPromiseLike(result)) {
				Promise.resolve(result).catch(ignoreUnawaitedFailure);
			}
		} catch {
			// The error handler failed as well. No channel is left.
		}
	};
	const deliver = (event: DiagnosticEvent): void => {
		try {
			const result: unknown = listener(event);
			if (isPromiseLike(result)) {
				Promise.resolve(result).catch((error: unknown) =>
					reportListenerError(error, event),
				);
			}
		} catch (error) {
			reportListenerError(error, event);
		}
	};
	/** Reports the first transient value of a key that has a cleanup hook. */
	const reportDisposableTransient = (
		serviceKey: string,
		container: DiagnosticContainerKind,
		resolution: { readonly path: readonly string[] },
		value: unknown,
	): void => {
		if (disposableTransientKeys.has(serviceKey) || !hasCleanupHook(value)) {
			return;
		}
		disposableTransientKeys.add(serviceKey);
		deliver({
			code: "DISPOSABLE_TRANSIENT",
			level: "warn",
			message: `Transient '${serviceKey}' created a value with a cleanup hook that Kizuna never invokes`,
			serviceKey,
			container,
			path: Object.freeze(resolution.path),
		});
	};

	const reporter: DiagnosticsReporter = {
		containerBuilt(keyCount, registrationCount, validation) {
			if (debugEnabled) {
				deliver({
					code: "CONTAINER_BUILT",
					level: "debug",
					message: `Built a container with ${keyCount} keys and ${registrationCount} registrations`,
					keyCount,
					registrationCount,
					validation,
				});
			}
		},
		scopeStarted() {
			if (debugEnabled) {
				deliver({
					code: "SCOPE_STARTED",
					level: "debug",
					message: "Started a scope",
				});
			}
		},
		containerDisposed(container, mode, failureCount) {
			if (debugEnabled) {
				deliver({
					code: "CONTAINER_DISPOSED",
					level: "debug",
					message: `Disposed a ${container} container with ${failureCount} ${failureCount === 1 ? "failure" : "failures"}`,
					container,
					mode,
					failureCount,
				});
			}
		},
		serviceCreated(service, container, resolution, value) {
			if (debugEnabled) {
				const serviceKey = service.getName();
				deliver({
					code: "SERVICE_CREATED",
					level: "debug",
					message: `Created '${serviceKey}'`,
					serviceKey,
					lifetime: service.getLifetime(),
					container,
					path: Object.freeze(resolution.path),
				});
			}
			if (warnEnabled && service.getLifetime() === "transient") {
				reportDisposableTransient(
					service.getName(),
					container,
					resolution,
					value,
				);
			}
		},
		undeclaredDependency: warnEnabled
			? (service, dependencyKey) => {
					const serviceKey = service.getName();
					deliver({
						code: "UNDECLARED_DEPENDENCY",
						level: "warn",
						message: `'${serviceKey}' resolved '${dependencyKey}' during its creation without declaring it`,
						serviceKey,
						lifetime: service.getLifetime(),
						dependencyKey,
					});
				}
			: undefined,
		unawaitedFailureSink(serviceKey, lifetime, operation) {
			return (error) => {
				deliver({
					code: "UNAWAITED_CLEANUP_FAILED",
					level: "error",
					message: `Cleanup of '${serviceKey}' failed, and no caller received the error`,
					serviceKey,
					lifetime,
					operation,
					error,
				});
			};
		},
	};
	return Object.freeze(reporter);
}
