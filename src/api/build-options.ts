import {
	type RootScopedServices,
	rootScopedModes,
	type ValidationMode,
	validationModes,
} from "../core/contracts.js";
import {
	createDiagnosticsReporter,
	type DiagnosticLevel,
	type DiagnosticListener,
	type DiagnosticListenerErrorHandler,
	type DiagnosticsReporter,
	diagnosticLevels,
	silentDiagnostics,
} from "../core/diagnostics.js";
import { InvalidBuildOptionsError } from "../core/errors.js";

/** Where the container reports diagnostic events, and from which level. */
export interface DiagnosticsOptions {
	/**
	 * Receives each event at or above `level`. Use a logger that exists before
	 * `build()`, and do not resolve services from the container here. Kizuna
	 * calls it as a method of this options object, so a class instance works.
	 */
	readonly listener: DiagnosticListener;
	/**
	 * `error` delivers only failures that no other channel reports. `warn`
	 * (the default) also delivers transient registrations whose values have a
	 * cleanup hook that Kizuna never invokes, and lookups of undeclared
	 * dependencies. `debug` also delivers build, scope, disposal, and creation
	 * events.
	 */
	readonly level?: DiagnosticLevel | undefined;
	/**
	 * Receives an error that `listener` throws, or the rejection of a Promise
	 * that it returns, with the event. Kizuna completes its own operation
	 * unchanged. Without this handler, Kizuna discards the error, so a failing
	 * logger cannot end the process. Kizuna also discards an error or a
	 * rejection of this handler. It runs inside Kizuna calls like the
	 * listener: use a logger that exists before `build()`, and do not resolve
	 * services from the container here. Kizuna also calls it as a method of
	 * this options object.
	 */
	readonly onListenerError?: DiagnosticListenerErrorHandler | undefined;
}

/** Without a limit, `disposeAsync()` starts every async cleanup at once. */
const unlimitedAsyncDisposalConcurrency = Number.POSITIVE_INFINITY;

/** Options for `ContainerBuilder.build()`. */
export interface ContainerBuildOptions {
	/**
	 * `eager` rejects invalid graphs during `build()`. `deferred` skips static
	 * graph validation. Actual lookup failures then occur during resolution.
	 */
	readonly validation?: ValidationMode | undefined;
	/** Reports diagnostic events to a listener. Without it, Kizuna reports nothing. */
	readonly diagnostics?: DiagnosticsOptions | undefined;
	/**
	 * The most async cleanups that `disposeAsync()` runs at once, also in the
	 * scopes of this container. A positive integer. Without it, every cleanup
	 * starts at once. A dependency still starts its cleanup only after its
	 * consumers.
	 */
	readonly maxAsyncDisposalConcurrency?: number | undefined;
	/**
	 * `reject` (the default) makes the root container throw a
	 * `ScopeRequiredError` when it resolves a scoped service, also through a
	 * transient or a multi-registration key. `allow` lets the root keep one
	 * value of each scoped service until the root is disposed, shared by every
	 * caller of the root.
	 */
	readonly rootScopedServices?: RootScopedServices | undefined;
}

const buildOptions: readonly (keyof ContainerBuildOptions)[] = [
	"validation",
	"diagnostics",
	"maxAsyncDisposalConcurrency",
	"rootScopedServices",
];

/** The checked build options with their defaults applied. @internal */
export interface ResolvedBuildOptions {
	readonly validation: ValidationMode;
	readonly diagnostics: DiagnosticsReporter;
	readonly maxAsyncDisposalConcurrency: number;
	readonly rootScopedServices: RootScopedServices;
}

/**
 * Checks the options of `build()` at runtime and applies their defaults.
 * TypeScript rejects these values already. The check protects JavaScript
 * callers and unsafe casts, so it reads every value as `unknown`.
 *
 * @throws {InvalidBuildOptionsError} If an option has an unsupported value
 * @internal
 */
export function resolveBuildOptions(
	options: ContainerBuildOptions,
): ResolvedBuildOptions {
	const received: unknown = options;
	if (!isPlainObject(received)) {
		throw new InvalidBuildOptionsError(
			"options",
			received,
			"Build options must be a plain object.",
		);
	}
	const unknown = unknownOption(received, buildOptions);
	if (unknown !== undefined) {
		throw new InvalidBuildOptionsError(
			unknown,
			received[unknown],
			`Unknown build option '${unknown}'. It must be ${alternatives(buildOptions)}.`,
		);
	}
	// Only undefined selects a default. null is an unsupported value.
	const validation =
		received.validation === undefined ? "eager" : received.validation;
	if (!isOneOf(validationModes, validation)) {
		throw invalidOption(
			"validation",
			received.validation,
			alternatives(validationModes),
		);
	}

	const rootScopedServices =
		received.rootScopedServices === undefined
			? "reject"
			: received.rootScopedServices;
	if (!isOneOf(rootScopedModes, rootScopedServices)) {
		throw invalidOption(
			"rootScopedServices",
			received.rootScopedServices,
			alternatives(rootScopedModes),
		);
	}

	return {
		validation,
		rootScopedServices,
		diagnostics: diagnosticsReporterFor(received.diagnostics),
		maxAsyncDisposalConcurrency: asyncDisposalLimitFor(
			received.maxAsyncDisposalConcurrency,
		),
	};
}

/**
 * Checks the options object of a method that has one option. Without this
 * check, a typing error in JavaScript has no effect and no message.
 *
 * @throws {TypeError} If the value is not a plain object or has another key
 * @internal
 */
export function ensureOnlyOption(
	method: string,
	option: string,
	options: unknown,
): void {
	if (
		options !== undefined &&
		!(isPlainObject(options) && unknownOption(options, [option]) === undefined)
	) {
		throw new TypeError(
			`The options of ${method}() must be an object with no other key than '${option}'.`,
		);
	}
}

function unknownOption(
	options: Record<string, unknown>,
	known: readonly string[],
): string | undefined {
	return Object.keys(options).find((key) => !known.includes(key));
}

function invalidOption(
	option: string,
	value: unknown,
	rule: string,
): InvalidBuildOptionsError {
	return new InvalidBuildOptionsError(
		option,
		value,
		`Build option '${option}' must be ${rule}.`,
	);
}

function asyncDisposalLimitFor(limit: unknown): number {
	if (limit === undefined) {
		return unlimitedAsyncDisposalConcurrency;
	}
	if (!isPositiveInteger(limit)) {
		throw invalidOption(
			"maxAsyncDisposalConcurrency",
			limit,
			"a positive integer",
		);
	}
	return limit;
}

function diagnosticsReporterFor(options: unknown): DiagnosticsReporter {
	if (options === undefined) {
		return silentDiagnostics;
	}
	if (!isPlainObject(options)) {
		throw invalidOption(
			"diagnostics",
			options,
			"a plain object with a listener",
		);
	}
	const { listener } = options;
	if (!isListener(listener)) {
		throw invalidOption("diagnostics.listener", listener, "a function");
	}
	const level = options.level === undefined ? "warn" : options.level;
	if (!isOneOf(diagnosticLevels, level)) {
		throw invalidOption(
			"diagnostics.level",
			options.level,
			alternatives(diagnosticLevels),
		);
	}
	const { onListenerError } = options;
	if (onListenerError !== undefined && !isErrorHandler(onListenerError)) {
		throw invalidOption(
			"diagnostics.onListenerError",
			onListenerError,
			"a function",
		);
	}
	// Both can be methods that use `this`, so they keep the options object.
	// Reflect.apply() also calls a function that has no bind() or its own one.
	return createDiagnosticsReporter(
		(event) => Reflect.apply(listener, options, [event]),
		level,
		onListenerError &&
			((error, event) =>
				Reflect.apply(onListenerError, options, [error, event])),
	);
}

/** True for an object literal or a class instance. Arrays, maps, and null are not. @internal */
export function isPlainObject(
	value: unknown,
): value is Record<string, unknown> {
	return Object.prototype.toString.call(value) === "[object Object]";
}

function isOneOf<T>(values: readonly T[], value: unknown): value is T {
	return (values as readonly unknown[]).includes(value);
}

function isPositiveInteger(value: unknown): value is number {
	return Number.isSafeInteger(value) && (value as number) > 0;
}

function isListener(value: unknown): value is DiagnosticListener {
	return typeof value === "function";
}

function isErrorHandler(
	value: unknown,
): value is DiagnosticListenerErrorHandler {
	return typeof value === "function";
}

/** Lists the allowed values for an error message, for example `'eager' or 'deferred'`. */
function alternatives(values: readonly string[]): string {
	return values.map((value) => `'${value}'`).join(" or ");
}
