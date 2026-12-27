import type { ServiceContainer } from "./interfaces.js";

/**
 * Factory function type for creating service instances.
 *
 * Factory functions receive the typed service locator as a parameter, allowing them
 * to resolve dependencies and create complex service instances. This is useful
 * for services that require custom initialization logic or conditional creation.
 *
 * The container calls each factory synchronously. If a singleton or scoped
 * factory returns a Promise, its lifecycle stores and returns an observer
 * Promise. The observer has the same result or rejection, but it can have a
 * different object identity. Its registry type is `Promise<Awaited<T>>` for a
 * Promise-like factory result. Each consumer must await it.
 *
 * Singleton and scoped lifecycles own their stored Promise. Their `disposeAsync()`
 * method waits for the Promise and cleans the resolved value. Transient values
 * are not tracked or cleaned.
 *
 * An active singleton or scoped lifecycle removes a rejected Promise from its
 * cache. The next resolution request invokes the factory again. The lifecycle
 * does not retry automatically. The stored Promise rethrows the rejection.
 *
 * @template TRegistry - The registry available when the factory is registered
 * @template T - The type of service the factory creates
 * @param container - The container or scope that resolves the service. A
 * singleton factory receives the singleton resolver of the root container
 * instead: it resolves singleton and transient services and rejects a scoped
 * service with a `CaptiveDependencyError`.
 * @returns An instance of type T
 *
 * Registration methods accept optional dependency keys after this function.
 * These keys add validation and disposal edges without changing this argument.
 * A registration can instead pass a key array before the factory. That factory
 * receives the resolved values of the keys and not this container.
 *
 * @internal This helper supports the builder implementation. It is not part of
 * the package-root API. Consumers should let registration methods infer it.
 */
export type Factory<TRegistry extends ServiceRegistry, T> = (
	container: ServiceContainer<TRegistry>,
) => T;

/**
 * Normalizes a cached Promise-like factory value to the native observer Promise
 * that singleton and scoped lifecycles return. Transient factories do not use
 * this type and keep their exact return value.
 *
 * @internal
 */
export type ObservedFactoryValue<T> =
	T extends PromiseLike<unknown> ? Promise<Awaited<T>> : T;

/**
 * Represents a service registry mapping string keys to their service types.
 * This is used internally to track registered services at the type level.
 * @internal
 *
 */
export type ServiceRegistry = Record<string, any>;

declare const multiRegistrationBrand: unique symbol;

/**
 * Registry entry for a key with multiple registrations from the `add*()`
 * methods. `getAll()` resolves the key to `T[]`. `get()` does not accept it.
 * A constructor dependency on the key receives `T[]`.
 *
 * @template T - The service type of one registration under the key
 */
export interface MultiRegistration<T> {
	readonly [multiRegistrationBrand]: T;
}

declare const scopeValuesBrand: unique symbol;
declare const untypedBrand: unique symbol;

/**
 * The part of a registry that holds the types of the declared scope values.
 * `declareScopeValue()` adds it. As a type alias and not an interface, it fits an
 * index signature such as `Record<string, unknown>`.
 *
 * @template TValues - The type of each value by its key
 */
export type ScopeValueDeclaration<TValues> = {
	readonly [scopeValuesBrand]: { readonly values: TValues };
};

/**
 * Adds a declared scope value to a registry: the service under its key, and
 * its type for the `values` option of `startScope()`. A registry with several
 * scope values is the intersection of these types. A scope rejects each
 * thenable, so no value of a Promise type fits.
 * @internal
 */
export type DeclaredScopeValue<K extends string, T> = Record<K, T> &
	ScopeValueDeclaration<Readonly<Record<K, Exclude<T, PromiseLike<unknown>>>>>;

/** The `values` of a container without declared scope values: an empty object. */
export interface NoDeclaredScopeValues {
	readonly [scopeValuesBrand]?: never;
}

/** The options of a scope in a container without declared scope values. */
export interface BaseScopeOptions {
	readonly values?: NoDeclaredScopeValues | undefined;
}

/**
 * The options of a scope. `void` lets a call leave them out. A declared value
 * removes `void` from the intersection and makes `values` required.
 *
 * This is a property lookup and not a conditional type: TypeScript then compares
 * two containers by their registries alone. With a conditional type it compares
 * each member again, which made `include()` many times slower.
 * @internal
 */
export type ScopeOptionsOf<TRegistry> = (TRegistry & {
	readonly [scopeValuesBrand]: BaseScopeOptions | void;
})[typeof scopeValuesBrand];

/**
 * The options as a rest parameter. The second part is `never`, but `any` for the
 * registry `any`. The parameter is then `any` too, and a call can leave it out.
 * @internal
 */
export type ScopeArgumentsOf<TRegistry> =
	| [options: ScopeOptionsOf<TRegistry>]
	| (TRegistry & { readonly [untypedBrand]: never })[typeof untypedBrand];

/** The scope values of a registry, to add them to another one. @internal */
export type ScopeValuesEntry<TRegistry> =
	TRegistry extends ScopeValueDeclaration<infer TValues>
		? ScopeValueDeclaration<TValues>
		: unknown;

type IsAny<T> = 0 extends 1 & T ? true : false;

/**
 * Only the `add*()` methods create a `MultiRegistration` entry. Every other
 * entry is a single registration, including an entry typed `any` or `never`.
 */
type IsMultiRegistrationEntry<TEntry> =
	IsAny<TEntry> extends true
		? false
		: [TEntry] extends [never]
			? false
			: [TEntry] extends [MultiRegistration<unknown>]
				? true
				: false;

/** Keys of a registry that hold one registration. */
export type SingleRegistrationKey<TRegistry> = {
	[K in keyof TRegistry]: IsMultiRegistrationEntry<TRegistry[K]> extends true
		? never
		: K;
}[keyof TRegistry];

/** Keys of a registry that hold multiple registrations. */
export type MultiRegistrationKey<TRegistry> = {
	[K in keyof TRegistry]: IsMultiRegistrationEntry<TRegistry[K]> extends true
		? K
		: never;
}[keyof TRegistry];

/** Service type of one registration in a multi-registration entry. */
export type MultiRegistrationService<TEntry> =
	TEntry extends MultiRegistration<infer T> ? T : unknown;

/**
 * Value that a constructor dependency receives for a registry entry: the
 * service itself, or all services of a multi-registration as an array.
 */
export type ResolvedDependency<TEntry> =
	TEntry extends MultiRegistration<infer T> ? T[] : TEntry;

/**
 * Utility type that adds a service to the registry under a multi-registration key.
 *
 * - If K is new, creates `Record<K, MultiRegistration<T>>`.
 * - If K already holds a multi-registration, widens its service type to `U | T`.
 * - If K already holds a single registration, resolves to `never`, which
 *   produces a compile-time error.
 *
 * @template TRegistry - The current service registry
 * @template K - The string key for the service
 * @template T - The service type being added
 */
export type AddToRegistry<
	TRegistry,
	K extends string,
	T,
> = K extends keyof TRegistry
	? TRegistry[K] extends MultiRegistration<infer U>
		? // A service type that the key already has adds nothing. Without this,
			// each add() would nest the registry one level deeper.
			(<G>() => G extends U | T ? 1 : 2) extends <G>() => G extends U ? 1 : 2
			? TRegistry
			: Omit<TRegistry, K> & Record<K, MultiRegistration<U | T>>
		: never
	: TRegistry & Record<K, MultiRegistration<T>>;

/**
 * Type-safe registrar interface that provides simplified registration methods.
 * This replaces the complex ServiceBuilderFactory for the new type-safe API.
 *
 * @template TRegistry - The current service registry
 * @template T - The service type being registered
 * @internal
 */
export interface TypeSafeRegistrar<TRegistry extends ServiceRegistry, T> {
	/**
	 * Use a constructor function to create the service.
	 * @param constructor - The constructor function
	 * @param dependencies - An optional array of dependency keys
	 */
	useType<TCtor extends new (...args: any[]) => T>(
		constructorType: TCtor,
		...dependencies: unknown[]
	): void;

	/**
	 * Use a factory function to create the service.
	 *
	 * With a factory first, the factory receives the container, and the
	 * optional keys after it only add validation and disposal edges. With a key
	 * array first, the factory that follows receives the resolved values of the
	 * keys in the same order.
	 * @param factory - Factory function, or the keys whose values it receives
	 * @param dependencies - Declared keys, or the factory after a key array
	 */
	useFactory(
		factory: Factory<TRegistry, T> | readonly string[],
		...dependencies: unknown[]
	): void;
}
