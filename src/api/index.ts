/**
 * Kizuna Dependency Injection Library
 *
 * A lightweight, type-safe dependency injection container for TypeScript/JavaScript applications.
 * Supports singleton, scoped, and transient service lifecycles with automatic dependency resolution.
 *
 * Features the unified ContainerBuilder with complete type safety and all registration patterns.
 *
 * @example
 * ```typescript
 * import { ContainerBuilder, interfaceToken } from '@shirudo/kizuna';
 *
 * const Database = interfaceToken<IDatabase>()('IDatabase');
 *
 * // The ultimate type-safe container - all patterns in one!
 * const container = new ContainerBuilder()
 *   // Constructor-based
 *   .registerSingleton('Logger', ConsoleLogger)
 *   .registerScoped('UserService', UserService, ['Logger'])
 *
 *   // Interface-based
 *   .registerSingletonInterface(Database, DatabaseService, ['Logger'])
 *
 *   // Factory-based
 *   .registerSingletonFactory('Config', ['Logger'], (logger) => {
 *     // logger has the type ConsoleLogger
 *     return { env: 'production', debug: false };
 *   })
 *   .build();
 *
 * const scope = container.startScope();
 * const userService = scope.get('UserService');    // Type: UserService ✅
 * const database = container.get(Database);        // Type: IDatabase ✅
 * const config = container.get('Config');          // Type: { env: string; debug: boolean } ✅
 * ```
 *
 * @packageDocumentation
 */

export type {
	DisposalMode,
	DisposalSignal,
	ServiceLifetime,
} from "../core/contracts.js";
export type {
	ContainerBuiltEvent,
	ContainerDisposedEvent,
	DiagnosticContainerKind,
	DiagnosticEvent,
	DiagnosticLevel,
	DiagnosticListener,
	DiagnosticListenerErrorHandler,
	DisposableTransientEvent,
	ScopeStartedEvent,
	ServiceCreatedEvent,
	UnawaitedCleanupFailedEvent,
	UndeclaredDependencyEvent,
} from "../core/diagnostics.js";
export type {
	RegistrationKind,
	SingletonBorrowFailureReason,
} from "../core/errors.js";
export {
	BuilderAlreadyBuiltError,
	CaptiveDependencyError,
	ContainerDisposedError,
	DisposalInProgressError,
	InvalidBuildOptionsError,
	InvalidModuleError,
	InvalidRegistrationError,
	InvalidScopeValuesError,
	InvalidServiceKeyError,
	RegistrationConflictError,
	RegistrationKindError,
	ScopeRequiredError,
	ServiceNotRegisteredError,
	ServiceResolutionError,
	SingletonBorrowError,
} from "../core/errors.js";
export type {
	ContainerBuildOptions,
	DiagnosticsOptions,
} from "./build-options.js";
export type { DisposalFailure, DisposalOperation } from "./container.js";
export {
	CircularDependencyError,
	DisposalError,
	ServiceContainerToken,
} from "./container.js";
export { ContainerBuilder } from "./container-builder.js";
export type {
	DisposeAsyncOptions,
	RootServiceContainer,
	ScopeArguments,
	ScopeOptions,
	ServiceContainer,
} from "./contracts/interfaces.js";
export type {
	EmptyScopeOptions,
	MultiRegistration,
	NoDeclaredScopeValues,
	ScopeValueDeclaration,
} from "./contracts/types.js";
export type { InterfaceToken } from "./interface-token.js";
export { interfaceToken } from "./interface-token.js";
export type {
	CaptiveDependencyIssue,
	CircularDependencyIssue,
	DisposedRegistrationIssue,
	InvalidServiceKeyIssue,
	MissingDependencyIssue,
	ValidationIssue,
	ValidationIssueCode,
	ValidationPathSegment,
} from "./validation.js";
export { ContainerValidationError } from "./validation.js";
