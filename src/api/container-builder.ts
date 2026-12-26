import { TypeSafeRegistrarImpl } from "../core/builders/type-safe-registrar.js";
import type { ConfigurableServiceLifecycle } from "../core/contracts.js";
import { InvalidModuleError, SingletonBorrowError } from "../core/errors.js";
import { BorrowedSingletonLifecycle } from "../core/scopes/borrowed-singleton.js";
import { ScopeValueLifecycle } from "../core/scopes/scope-value.js";
import { ScopedLifecycle } from "../core/scopes/scoped.js";
import { SingletonLifecycle } from "../core/scopes/singleton.js";
import { TransientLifecycle } from "../core/scopes/transient.js";
import { ServiceCatalog } from "../core/services/service-catalog.js";
import { ServiceWrapper } from "../core/services/service-wrapper.js";
import { BaseContainerBuilder } from "./base-container-builder.js";
import {
	type BorrowableSingletonSource,
	borrowableSourceCapability,
	isBorrowedSingletonReference,
} from "./borrowed-singleton-capability.js";
import {
	type ContainerBuildOptions,
	resolveBuildOptions,
} from "./build-options.js";
import { Container } from "./container.js";
import type { RootServiceContainer } from "./contracts/interfaces.js";
import type {
	AddToRegistry,
	DeclaredScopeValue,
	Factory,
	MultiRegistration,
	ObservedFactoryValue,
	ResolvedDependency,
	ScopeValuesEntry,
	ServiceRegistry,
	SingleRegistrationKey,
	TypeSafeRegistrar,
} from "./contracts/types.js";
import type {
	InterfaceToken,
	InterfaceTokenKey,
	InterfaceTokenService,
	RegisteredInterfaceToken,
	SingleInterfaceToken,
} from "./interface-token.js";
import type { LiteralServiceKey } from "./literal-service-key.js";
import { ContainerValidationError } from "./validation.js";

type ServiceConstructor = new (...args: any[]) => any;

type IsSameType<A, B> =
	(<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
		? (<T>() => T extends B ? 1 : 2) extends <T>() => T extends A ? 1 : 2
			? true
			: false
		: false;

type MatchingSeenSignature<TSeen, TSignature> = TSeen extends unknown
	? IsSameType<TSeen, TSignature>
	: never;

/** Rotates the final visible overload until the inferred signature repeats. */
type InternalConstructorSignatures<TCtor, TSeen = never> = TCtor extends new (
	// The constraint also infers a readonly rest parameter.
	...args: infer TParameters extends readonly unknown[]
) => infer TResult
	? true extends MatchingSeenSignature<
			TSeen,
			new (
				...args: TParameters
			) => TResult
		>
		? never
		:
				| (new (
						...args: TParameters
				  ) => TResult)
				| InternalConstructorSignatures<
						(new (...args: TParameters) => TResult) & TCtor,
						TSeen | (new (...args: TParameters) => TResult)
				  >
	: never;

/** Converts public constructor overloads to a union without a library-defined limit. */
type ConstructorOverloads<TCtor> = InternalConstructorSignatures<TCtor>;

/** As `ConstructorParameters`, which is `never` for a readonly rest parameter. */
type ParametersOf<TCtor> = TCtor extends new (
	...args: infer TParameters extends readonly unknown[]
) => unknown
	? TParameters
	: never;

type InstanceOf<TCtor> = TCtor extends ServiceConstructor
	? InstanceType<TCtor>
	: never;

type ConstructorParameterTuples<TCtor extends ServiceConstructor> =
	ParametersOf<ConstructorOverloads<TCtor>>;

type ConstructedService<TCtor extends ServiceConstructor> = InstanceOf<
	ConstructorOverloads<TCtor>
>;

type InterfaceImplementationConstructor<
	TInterface,
	TCtor extends ServiceConstructor,
> = [ConstructedService<TCtor>] extends [TInterface] ? TCtor : never;

type MatchingDependencyKey<TRegistry, TParameter> = {
	[K in Extract<keyof TRegistry, string>]: ResolvedDependency<
		TRegistry[K]
	> extends TParameter
		? K
		: never;
}[Extract<keyof TRegistry, string>];

/**
 * The arguments after the class of a constructor registration: one array of
 * keys. The array is optional when the constructor needs no argument. The
 * `infer` shows TypeScript before 5.4 that the keys are an array, so the
 * declarations check without `skipLibCheck` from TypeScript 5.2 on.
 */
type DependencyArguments<
	TRegistry,
	TParameters extends readonly unknown[],
> = TParameters extends unknown
	? KeysFor<
			TRegistry,
			SuppliedParameters<TParameters>
		> extends infer TKeys extends string[]
		? [] extends TKeys
			? [dependencies?: readonly [...TKeys]]
			: [dependencies: readonly [...TKeys]]
		: never
	: never;

/**
 * Each parameter type in a tuple of its own. `Required` then removes only the
 * optional element, and not the `undefined` that a parameter accepts.
 */
type Boxed<TParameters extends readonly unknown[]> = {
	[I in keyof TParameters]: [TParameters[I]];
};

/**
 * The parameter lists that a key array can supply, with boxed types. An
 * optional element also accepts `undefined`, which is not a key. So optional
 * parameters give one list for each count of supplied parameters, and each list
 * has only required elements. Other parameters stay as they are.
 */
type SuppliedParameters<TParameters extends readonly unknown[]> =
	undefined extends TParameters[number]
		? LeadingParameters<Required<Boxed<TParameters>>, Boxed<TParameters>>
		: Boxed<TParameters>;

/**
 * `TSupplied` and each shorter list that still has all required parameters.
 * `TFound` collects them, so that many parameters need no deep recursion.
 */
type LeadingParameters<
	TSupplied extends readonly unknown[],
	TParameters extends readonly unknown[],
	TFound = never,
> = TSupplied extends TParameters
	? TSupplied extends readonly [...infer TShorter, unknown]
		? LeadingParameters<TShorter, TParameters, TFound | TSupplied>
		: number extends TSupplied["length"]
			? LeadingParameters<
					FixedParameters<TSupplied>,
					TParameters,
					TFound | TSupplied
				>
			: TFound | TSupplied
	: TFound;

/** The parameters before a rest parameter. */
type FixedParameters<
	TParameters extends readonly unknown[],
	TFixed extends readonly unknown[] = [],
> = TParameters extends readonly [infer TFirst, ...infer TOthers]
	? FixedParameters<TOthers, [...TFixed, TFirst]>
	: TFixed;

/**
 * The keys for boxed constructor parameters. Each parameter also takes a string type
 * that names the rule. No string literal has its property, so it only changes
 * the type error. It stays inline, so that the error shows its text.
 */
type KeysFor<TRegistry, TParameters extends readonly unknown[]> = {
	// A readonly rest parameter must give a mutable array of keys.
	-readonly [I in keyof TParameters]:
		| MatchingDependencyKey<
				TRegistry,
				TParameters[I] extends readonly [infer TParameter] ? TParameter : never
		  >
		| (string & {
				readonly [K in `Constructor ${I extends string ? `parameter ${I}` : "rest parameter"} needs a key registered above this registration with a matching type`]: never;
		  });
};

/**
 * Accepts one fixed key of a single registration. For any other string, it is
 * the union of these keys, so that the error and the completions show them. No
 * key has the property that names the rule for a union.
 */
type BorrowableKey<TRegistry, K extends string> = [K] extends [
	SingleRegistrationKey<TRegistry>,
]
	? [LiteralServiceKey<K>] extends [never]
		? K & { readonly "borrowSingletonFrom() needs one fixed key": never }
		: K
	: string & SingleRegistrationKey<TRegistry>;

/**
 * Keys with multiple registrations above whose service type the module
 * widens: it needs or adds a service type that the entry above does not
 * cover.
 */
type WidenedKeys<TAbove, TModule> = {
	[K in keyof TAbove & keyof TModule]: TAbove[K] extends MultiRegistration<
		infer TService
	>
		? 0 extends 1 & TModule[K]
			? never
			: [TModule[K]] extends [never]
				? never
				: TModule[K] extends MultiRegistration<infer TAdded>
					? [TAdded] extends [TService]
						? never
						: K
					: never
		: never;
}[keyof TAbove & keyof TModule];

/**
 * The entries that a registry requires: no optional key and no index
 * signature, so that `include()` claims only keys that the module has.
 */
type RequiredEntries<TRegistry> = {
	[K in keyof TRegistry as K extends string | number
		? {} extends Pick<TRegistry, K>
			? never
			: K
		: never]: TRegistry[K];
};

type UnionToIntersection<TUnion> = (
	TUnion extends unknown
		? (value: TUnion) => void
		: never
) extends (value: infer TIntersection) => void
	? TIntersection
	: never;

/**
 * The entry of a widened key with the service types of both. It is computed
 * here, not read through the registry above, so that a chain of includes
 * does not nest one more type for each module.
 */
type WidenedEntry<TAbove, TModule, K> = K extends keyof TAbove & keyof TModule
	? TAbove[K] extends MultiRegistration<infer TService>
		? TModule[K] extends MultiRegistration<infer TAdded>
			? Record<K, MultiRegistration<TService | TAdded>>
			: never
		: never
	: never;

/**
 * The registry after `include()`: the entries above and the new keys of the
 * module. A key with multiple registrations that the module widens has the
 * service types of both, where an intersection would claim that each service
 * has both types. A module typed `any` adds no keys, and a module adds no
 * optional key and no index signature.
 */
type IncludedRegistry<TAbove, TModule> = [TModule] extends [never]
	? never
	: 0 extends 1 & TModule
		? TAbove
		: MergedRegistry<TAbove, RequiredEntries<TModule>> &
				ScopeValuesEntry<TModule>;

type MergedRegistry<
	TAbove,
	TModule,
	TWidened = WidenedKeys<TAbove, TModule>,
> = [TWidened] extends [never]
	? TAbove & Omit<TModule, Extract<keyof TAbove, string | number>>
	: Omit<TAbove, TWidened & keyof TAbove> &
			Omit<TModule, Extract<keyof TAbove, string | number>> &
			UnionToIntersection<WidenedEntry<TAbove, TModule, TWidened>>;

type FactoryDependencyKey<TRegistry> = Extract<keyof TRegistry, string>;

/**
 * A key in a key array. Any string fits, so a missing key fails with the
 * message of `RegisteredAbove` instead of an overload that does not fit. The
 * parameter adds an array of the registered keys, which gives completions.
 */
type NamedKey<TRegistry> = FactoryDependencyKey<TRegistry> | (string & {});

/**
 * Adds each key that no registration above has as a required property of the
 * factory type, so that the type error names the key. It adds nothing when
 * every key is registered.
 */
type RegisteredAbove<
	TRegistry,
	TKeys extends readonly unknown[],
> = MissingKeyMessages<Exclude<TKeys[number], FactoryDependencyKey<TRegistry>>>;

type MissingKeyMessages<TMissing> = [TMissing] extends [never]
	? unknown
	: // A key typed `any` is not checked, as before.
		0 extends 1 & TMissing
		? unknown
		: {
				readonly [K in TMissing &
					string as `Key "${K}" is not registered above this registration`]: never;
			};

/**
 * The factory parameter of a registration whose factory receives a container.
 * `TFactory` is the argument itself. When it is a key array, which belongs to
 * the other form, the check names its missing keys, because TypeScript 7
 * reports only the error of the last overload.
 */
type CheckedFactory<
	TRegistry extends ServiceRegistry,
	T,
	TFactory,
> = RegisteredAbove<
	TRegistry,
	TFactory extends readonly unknown[] ? TFactory : []
> &
	TFactory &
	Factory<TRegistry, T>;

/**
 * Values that a factory receives for its keys, in key order.
 *
 * A fixed element of the key tuple has a numeric index such as `"0"`, so its
 * value is always present. A rest element or a key array without a fixed
 * length gets `undefined` in its value type, because the array can be shorter
 * than the parameter list of the factory.
 */
type InjectedValues<TRegistry, TKeys extends readonly unknown[]> = {
	-readonly [I in keyof TKeys]: I extends `${number}`
		? InjectedValue<TRegistry, TKeys[I]>
		: InjectedValue<TRegistry, TKeys[I]> | undefined;
};

/**
 * The value for one key. An interface token is not a property name of the
 * registry, so its plain key finds the entry.
 */
type InjectedValue<TRegistry, TKey> = ResolvedDependency<
	TRegistry[PlainKey<TKey> & keyof TRegistry]
>;

type PlainKey<TKey> =
	TKey extends InterfaceToken<unknown, string> ? InterfaceTokenKey<TKey> : TKey;

/** Factory that receives the resolved values of its keys instead of a container. */
type InjectedFactory<TRegistry, TKeys extends readonly unknown[], T> = (
	...values: InjectedValues<TRegistry, TKeys>
) => T;

/**
 * ContainerBuilder provides a unified, fully type-safe API for dependency injection.
 * Combines all registration patterns with complete type safety and IDE autocompletion.
 *
 * Features:
 * - **Full type safety**: Compile-time type checking with automatic type inference
 * - **Multiple registration patterns**: Constructor-based, interface-based, and factory-based
 * - **All lifecycles**: Singleton, scoped, and transient service lifetimes
 * - **Factory functions**: Support for complex service initialization with type-safe container access
 * - **Interface registration**: Type-safe interface-to-implementation mapping
 * - **Singleton borrowing**: Selective, non-owning imports from another container
 * - **Dependency injection**: Automatic resolution of service dependencies
 *
 * @template TRegistry - The service registry type tracking registered services
 *
 * @remarks Each registration method changes this builder and returns it. It
 * does not return a copy. Do not branch a builder: two variants that register
 * on one base builder share all registrations, and after a successful
 * `build()` the second `build()` throws a `BuilderAlreadyBuiltError`. Use a
 * function that creates a new base builder for each variant.
 *
 * @example
 * ```typescript
 * const Database = interfaceToken<IDatabase>()('IDatabase');
 * const Cache = interfaceToken<ICache>()('ICache');
 *
 * // The ultimate type-safe container - all patterns in one!
 * const container = new ContainerBuilder()
 *   // Constructor-based registration
 *   .registerSingleton('Logger', ConsoleLogger)
 *   .registerScoped('UserService', UserService, ['Logger'])
 *
 *   // Interface-based registration
 *   .registerSingletonInterface(Database, DatabaseService, ['Logger'])
 *   .registerScopedInterface(Cache, RedisCache, ['Logger'])
 *
 *   // Factory-based registration
 *   .registerSingletonFactory('Config', ['Logger'], (logger) => {
 *     // logger has the type ConsoleLogger
 *     return { env: 'production', debug: false };
 *   })
 *   .registerScopedFactory('RequestId', () => crypto.randomUUID())
 *
 *   .build();
 *
 * // Fully type-safe resolution
 * const logger = container.get('Logger');        // Type: ConsoleLogger
 * const database = container.get(Database);      // Type: IDatabase
 * const config = container.get('Config');        // Type: { env: string; debug: boolean }
 *
 * // Scoped services resolve from a scope
 * const scope = container.startScope();
 * const userService = scope.get('UserService');  // Type: UserService
 * ```
 *
 */
export class ContainerBuilder<
	TRegistry extends ServiceRegistry = {},
> extends BaseContainerBuilder {
	/**
	 * Exists only for the type check: TypeScript compares registries through it.
	 * @internal
	 */
	declare readonly "~registry": TRegistry;

	/** Creates a root builder with an empty service registry. */
	constructor(
		..._rootRegistryOnly: keyof TRegistry extends never ? [] : [never]
	) {
		super();
	}

	/**
	 * Borrows one directly owned singleton from a Kizuna root container.
	 *
	 * The source keeps ownership. A scope or another borrower cannot lend the
	 * registration. Dispose each borrower before the source container.
	 *
	 * @template TSourceRegistry - The registry of the source root container
	 * @template TToken - A registered interface token in the source registry
	 * @template K - A fixed string key in the source registry
	 * @param source - The compatible root container that owns the singleton
	 * @param token - The registered interface token to borrow
	 * @param key - The registered singleton key to borrow
	 * @returns This builder with the borrowed service in its registry type
	 * @throws {SingletonBorrowError} If the source is not a compatible root
	 * container, or does not own the singleton. `reason` names the cause.
	 * @throws {ContainerDisposedError} If the source is disposed
	 */
	borrowSingletonFrom<
		TSourceRegistry extends ServiceRegistry,
		TToken extends InterfaceToken<unknown, string>,
	>(
		source: RootServiceContainer<TSourceRegistry>,
		token: SingleInterfaceToken<TToken> &
			RegisteredInterfaceToken<TSourceRegistry, TToken>,
	): ContainerBuilder<
		TRegistry & Record<InterfaceTokenKey<TToken>, InterfaceTokenService<TToken>>
	>;
	borrowSingletonFrom<
		TSourceRegistry extends ServiceRegistry,
		K extends string,
	>(
		source: RootServiceContainer<TSourceRegistry>,
		key: [K] extends [InterfaceToken<unknown, string>]
			? never
			: BorrowableKey<TSourceRegistry, K>,
	): ContainerBuilder<
		TRegistry & Record<K, TSourceRegistry[K & keyof TSourceRegistry]>
	>;
	borrowSingletonFrom(
		source: RootServiceContainer<ServiceRegistry>,
		key: string,
	): ContainerBuilder<any> {
		this.ensureNotBuilt();
		this.validateServiceName(key);

		// JavaScript callers can pass null or undefined.
		const borrow = (
			source as unknown as Partial<BorrowableSingletonSource> | null | undefined
		)?.[borrowableSourceCapability];
		if (typeof borrow !== "function") {
			throw new SingletonBorrowError(
				key,
				"INCOMPATIBLE_SOURCE",
				"The source must be a compatible Kizuna root container",
			);
		}
		const reference = borrow.call(source, key);
		if (!isBorrowedSingletonReference(reference)) {
			throw new SingletonBorrowError(
				key,
				"INVALID_REFERENCE",
				"The source returned an invalid singleton reference",
			);
		}

		const serviceWrapper = new ServiceWrapper(
			key,
			new BorrowedSingletonLifecycle(reference),
			[],
		);
		this.registerService(key, serviceWrapper);
		return this as ContainerBuilder<any>;
	}

	/**
	 * Declares a value that each scope receives when it starts, such as the
	 * current request or user. `startScope()` and `runInScope()` then need it in
	 * their `values` option.
	 *
	 * The key has the lifetime `scoped`: scoped and transient services can depend
	 * on it, a singleton and the root container cannot resolve it. Kizuna never
	 * cleans the value up.
	 *
	 * @template TToken - An interface token with the type of the value
	 * @param token - The token that names the key and the type of the value
	 * @returns A new ContainerBuilder type with the declared value
	 *
	 * @example
	 * ```typescript
	 * const CurrentUser = interfaceToken<User>()('currentUser');
	 *
	 * const container = new ContainerBuilder()
	 *   .declareScopeValue(CurrentUser)
	 *   .registerScoped('orders', OrderService, ['currentUser'])
	 *   .build();
	 *
	 * const scope = container.startScope({ values: { currentUser: user } });
	 * ```
	 */
	declareScopeValue<TToken extends InterfaceToken<unknown, string>>(
		token: SingleInterfaceToken<TToken>,
	): ContainerBuilder<
		TRegistry &
			DeclaredScopeValue<
				InterfaceTokenKey<TToken>,
				InterfaceTokenService<TToken>
			>
	> {
		const key = token as unknown as string;
		this.ensureNotBuilt();
		this.validateServiceName(key);
		this.registerService(
			key,
			new ServiceWrapper(key, new ScopeValueLifecycle(), []),
		);
		return this as ContainerBuilder<any>;
	}

	// =================
	// CONSTRUCTOR-BASED REGISTRATION
	// =================

	/**
	 * Registers a service with singleton lifetime using constructor and dependencies.
	 *
	 * @template K - One fixed string key for the service
	 * @template TCtor - The service constructor type
	 * @param key - One fixed string key that identifies the service
	 * @param serviceType - The service constructor
	 * @param dependencies - An array of keys that match the constructor parameters by type and position
	 * @returns This builder, not a copy, with the updated registry type
	 * @remarks Register each dependency before you use its key in this method.
	 */
	registerSingleton<K extends string, TCtor extends ServiceConstructor>(
		key: LiteralServiceKey<K>,
		serviceType: TCtor,
		...dependencies: DependencyArguments<
			TRegistry,
			ConstructorParameterTuples<TCtor>
		>
	): ContainerBuilder<TRegistry & Record<K, ConstructedService<TCtor>>> {
		const configurator = (
			registrar: TypeSafeRegistrar<TRegistry, ConstructedService<TCtor>>,
		) => {
			registrar.useType(serviceType, ...dependencies);
		};
		return this.registerTypeSafe(key, configurator, new SingletonLifecycle());
	}

	/**
	 * Registers a service with scoped lifetime using constructor and dependencies.
	 *
	 * @template K - One fixed string key for the service
	 * @template TCtor - The service constructor type
	 * @param key - One fixed string key that identifies the service
	 * @param serviceType - The service constructor
	 * @param dependencies - An array of keys that match the constructor parameters by type and position
	 * @returns This builder, not a copy, with the updated registry type
	 * @remarks Register each dependency before you use its key in this method.
	 */
	registerScoped<K extends string, TCtor extends ServiceConstructor>(
		key: LiteralServiceKey<K>,
		serviceType: TCtor,
		...dependencies: DependencyArguments<
			TRegistry,
			ConstructorParameterTuples<TCtor>
		>
	): ContainerBuilder<TRegistry & Record<K, ConstructedService<TCtor>>> {
		const configurator = (
			registrar: TypeSafeRegistrar<TRegistry, ConstructedService<TCtor>>,
		) => {
			registrar.useType(serviceType, ...dependencies);
		};
		return this.registerTypeSafe(key, configurator, new ScopedLifecycle());
	}

	/**
	 * Registers a service with transient lifetime using constructor and dependencies.
	 *
	 * @template K - One fixed string key for the service
	 * @template TCtor - The service constructor type
	 * @param key - One fixed string key that identifies the service
	 * @param serviceType - The service constructor
	 * @param dependencies - An array of keys that match the constructor parameters by type and position
	 * @returns This builder, not a copy, with the updated registry type
	 * @remarks Register each dependency before you use its key in this method.
	 */
	registerTransient<K extends string, TCtor extends ServiceConstructor>(
		key: LiteralServiceKey<K>,
		serviceType: TCtor,
		...dependencies: DependencyArguments<
			TRegistry,
			ConstructorParameterTuples<TCtor>
		>
	): ContainerBuilder<TRegistry & Record<K, ConstructedService<TCtor>>> {
		const configurator = (
			registrar: TypeSafeRegistrar<TRegistry, ConstructedService<TCtor>>,
		) => {
			registrar.useType(serviceType, ...dependencies);
		};
		return this.registerTypeSafe(key, configurator, new TransientLifecycle());
	}

	// =================
	// INTERFACE-BASED REGISTRATION
	// =================

	/**
	 * Registers an interface implementation with singleton lifetime.
	 *
	 * @template TToken - The interface token type
	 * @template TCtor - The implementation constructor type
	 * @param token - The token that defines the interface type and service key
	 * @param implementationType - The concrete implementation constructor
	 * @param dependencies - An array of keys that match the implementation parameters by type and position
	 * @returns This builder, not a copy, with the updated registry type
	 */
	registerSingletonInterface<
		TToken extends InterfaceToken<unknown, string>,
		TCtor extends ServiceConstructor,
	>(
		token: SingleInterfaceToken<TToken>,
		implementationType: InterfaceImplementationConstructor<
			InterfaceTokenService<TToken>,
			TCtor
		>,
		...dependencies: DependencyArguments<
			TRegistry,
			ConstructorParameterTuples<TCtor>
		>
	): ContainerBuilder<
		TRegistry & Record<InterfaceTokenKey<TToken>, InterfaceTokenService<TToken>>
	> {
		const configurator = (
			registrar: TypeSafeRegistrar<TRegistry, InterfaceTokenService<TToken>>,
		) => {
			registrar.useType(implementationType, ...dependencies);
		};
		return this.registerTypeSafe<
			InterfaceTokenKey<TToken>,
			InterfaceTokenService<TToken>
		>(
			token as unknown as InterfaceTokenKey<TToken>,
			configurator,
			new SingletonLifecycle(),
		);
	}

	/**
	 * Registers an interface implementation with scoped lifetime.
	 *
	 * @template TToken - The interface token type
	 * @template TCtor - The implementation constructor type
	 * @param token - The token that defines the interface type and service key
	 * @param implementationType - The concrete implementation constructor
	 * @param dependencies - An array of keys that match the implementation parameters by type and position
	 * @returns This builder, not a copy, with the updated registry type
	 */
	registerScopedInterface<
		TToken extends InterfaceToken<unknown, string>,
		TCtor extends ServiceConstructor,
	>(
		token: SingleInterfaceToken<TToken>,
		implementationType: InterfaceImplementationConstructor<
			InterfaceTokenService<TToken>,
			TCtor
		>,
		...dependencies: DependencyArguments<
			TRegistry,
			ConstructorParameterTuples<TCtor>
		>
	): ContainerBuilder<
		TRegistry & Record<InterfaceTokenKey<TToken>, InterfaceTokenService<TToken>>
	> {
		const configurator = (
			registrar: TypeSafeRegistrar<TRegistry, InterfaceTokenService<TToken>>,
		) => {
			registrar.useType(implementationType, ...dependencies);
		};
		return this.registerTypeSafe<
			InterfaceTokenKey<TToken>,
			InterfaceTokenService<TToken>
		>(
			token as unknown as InterfaceTokenKey<TToken>,
			configurator,
			new ScopedLifecycle(),
		);
	}

	/**
	 * Registers an interface implementation with transient lifetime.
	 *
	 * @template TToken - The interface token type
	 * @template TCtor - The implementation constructor type
	 * @param token - The token that defines the interface type and service key
	 * @param implementationType - The concrete implementation constructor
	 * @param dependencies - An array of keys that match the implementation parameters by type and position
	 * @returns This builder, not a copy, with the updated registry type
	 */
	registerTransientInterface<
		TToken extends InterfaceToken<unknown, string>,
		TCtor extends ServiceConstructor,
	>(
		token: SingleInterfaceToken<TToken>,
		implementationType: InterfaceImplementationConstructor<
			InterfaceTokenService<TToken>,
			TCtor
		>,
		...dependencies: DependencyArguments<
			TRegistry,
			ConstructorParameterTuples<TCtor>
		>
	): ContainerBuilder<
		TRegistry & Record<InterfaceTokenKey<TToken>, InterfaceTokenService<TToken>>
	> {
		const configurator = (
			registrar: TypeSafeRegistrar<TRegistry, InterfaceTokenService<TToken>>,
		) => {
			registrar.useType(implementationType, ...dependencies);
		};
		return this.registerTypeSafe<
			InterfaceTokenKey<TToken>,
			InterfaceTokenService<TToken>
		>(
			token as unknown as InterfaceTokenKey<TToken>,
			configurator,
			new TransientLifecycle(),
		);
	}

	// =================
	// FACTORY-BASED REGISTRATION
	// =================

	/**
	 * Registers a service with singleton lifetime using a factory that receives the
	 * resolved values of its dependency keys.
	 *
	 * The keys are declared dependencies. Validation and disposal order use
	 * them like constructor dependencies.
	 *
	 * @template K - The string key for the service
	 * @template TKeys - The dependency keys (inferred from the key array)
	 * @template T - The service type (inferred from factory return)
	 * @param key - The string key used to identify the service
	 * @param dependencies - Existing keys whose values the factory receives
	 * @param factory - Factory function that receives the values in key order
	 * @returns This builder, not a copy, with the updated registry type
	 */
	registerSingletonFactory<
		K extends string,
		const TKeys extends readonly NamedKey<TRegistry>[],
		T,
	>(
		key: LiteralServiceKey<K> & RegisteredAbove<TRegistry, TKeys>,
		dependencies: TKeys | readonly FactoryDependencyKey<TRegistry>[],
		factory: InjectedFactory<TRegistry, TKeys, T>,
	): ContainerBuilder<TRegistry & Record<K, ObservedFactoryValue<T>>>;
	/**
	 * Registers a service using a factory function with singleton lifetime.
	 *
	 * @template K - The string key for the service
	 * @template T - The service type (inferred from factory return)
	 * @template TFactory - The factory argument, so that a type error can name the keys of a key array
	 * @param key - The string key used to identify the service
	 * @param factory - Factory function that creates the service with type-safe container access
	 * @param dependencies - Existing keys that the factory resolves through its container
	 * @returns This builder, not a copy, with the updated registry type
	 */
	registerSingletonFactory<K extends string, T, const TFactory = unknown>(
		key: LiteralServiceKey<K>,
		factory: CheckedFactory<TRegistry, T, TFactory>,
		...dependencies: FactoryDependencyKey<TRegistry>[]
	): ContainerBuilder<TRegistry & Record<K, ObservedFactoryValue<T>>>;
	registerSingletonFactory(
		key: string,
		factory: Factory<TRegistry, unknown> | readonly string[],
		...dependencies: unknown[]
	): ContainerBuilder<any> {
		const configurator = (registrar: TypeSafeRegistrar<TRegistry, unknown>) => {
			registrar.useFactory(factory, ...dependencies);
		};
		return this.registerTypeSafe(key, configurator, new SingletonLifecycle());
	}

	/**
	 * Registers a service with scoped lifetime using a factory that receives the
	 * resolved values of its dependency keys.
	 *
	 * The keys are declared dependencies. Validation and disposal order use
	 * them like constructor dependencies.
	 *
	 * @template K - The string key for the service
	 * @template TKeys - The dependency keys (inferred from the key array)
	 * @template T - The service type (inferred from factory return)
	 * @param key - The string key used to identify the service
	 * @param dependencies - Existing keys whose values the factory receives
	 * @param factory - Factory function that receives the values in key order
	 * @returns This builder, not a copy, with the updated registry type
	 */
	registerScopedFactory<
		K extends string,
		const TKeys extends readonly NamedKey<TRegistry>[],
		T,
	>(
		key: LiteralServiceKey<K> & RegisteredAbove<TRegistry, TKeys>,
		dependencies: TKeys | readonly FactoryDependencyKey<TRegistry>[],
		factory: InjectedFactory<TRegistry, TKeys, T>,
	): ContainerBuilder<TRegistry & Record<K, ObservedFactoryValue<T>>>;
	/**
	 * Registers a service using a factory function with scoped lifetime.
	 *
	 * @template K - The string key for the service
	 * @template T - The service type (inferred from factory return)
	 * @template TFactory - The factory argument, so that a type error can name the keys of a key array
	 * @param key - The string key used to identify the service
	 * @param factory - Factory function that creates the service with type-safe container access
	 * @param dependencies - Existing keys that the factory resolves through its container
	 * @returns This builder, not a copy, with the updated registry type
	 */
	registerScopedFactory<K extends string, T, const TFactory = unknown>(
		key: LiteralServiceKey<K>,
		factory: CheckedFactory<TRegistry, T, TFactory>,
		...dependencies: FactoryDependencyKey<TRegistry>[]
	): ContainerBuilder<TRegistry & Record<K, ObservedFactoryValue<T>>>;
	registerScopedFactory(
		key: string,
		factory: Factory<TRegistry, unknown> | readonly string[],
		...dependencies: unknown[]
	): ContainerBuilder<any> {
		const configurator = (registrar: TypeSafeRegistrar<TRegistry, unknown>) => {
			registrar.useFactory(factory, ...dependencies);
		};
		return this.registerTypeSafe(key, configurator, new ScopedLifecycle());
	}

	/**
	 * Registers a service with transient lifetime using a factory that receives the
	 * resolved values of its dependency keys.
	 *
	 * The keys are declared dependencies. Validation and disposal order use
	 * them like constructor dependencies.
	 *
	 * @template K - The string key for the service
	 * @template TKeys - The dependency keys (inferred from the key array)
	 * @template T - The service type (inferred from factory return)
	 * @param key - The string key used to identify the service
	 * @param dependencies - Existing keys whose values the factory receives
	 * @param factory - Factory function that receives the values in key order
	 * @returns This builder, not a copy, with the updated registry type
	 */
	registerTransientFactory<
		K extends string,
		const TKeys extends readonly NamedKey<TRegistry>[],
		T,
	>(
		key: LiteralServiceKey<K> & RegisteredAbove<TRegistry, TKeys>,
		dependencies: TKeys | readonly FactoryDependencyKey<TRegistry>[],
		factory: InjectedFactory<TRegistry, TKeys, T>,
	): ContainerBuilder<TRegistry & Record<K, T>>;
	/**
	 * Registers a service using a factory function with transient lifetime.
	 *
	 * @template K - The string key for the service
	 * @template T - The service type (inferred from factory return)
	 * @template TFactory - The factory argument, so that a type error can name the keys of a key array
	 * @param key - The string key used to identify the service
	 * @param factory - Factory function that creates the service with type-safe container access
	 * @param dependencies - Existing keys that the factory resolves through its container
	 * @returns This builder, not a copy, with the updated registry type
	 */
	registerTransientFactory<K extends string, T, const TFactory = unknown>(
		key: LiteralServiceKey<K>,
		factory: CheckedFactory<TRegistry, T, TFactory>,
		...dependencies: FactoryDependencyKey<TRegistry>[]
	): ContainerBuilder<TRegistry & Record<K, T>>;
	registerTransientFactory(
		key: string,
		factory: Factory<TRegistry, unknown> | readonly string[],
		...dependencies: unknown[]
	): ContainerBuilder<any> {
		const configurator = (registrar: TypeSafeRegistrar<TRegistry, unknown>) => {
			registrar.useFactory(factory, ...dependencies);
		};
		return this.registerTypeSafe(key, configurator, new TransientLifecycle());
	}

	// =================
	// MULTI-REGISTRATION (add* = append semantics)
	// =================

	/**
	 * Appends a singleton service under a multi-registration key.
	 * Multiple services can be registered under the same key and resolved together via `getAll()`.
	 * Cannot be mixed with `register*()` for the same key.
	 *
	 * @template K - One fixed string key for the multi-registration
	 * @template TCtor - The service constructor type
	 * @param key - One fixed string key for this group of services
	 * @param serviceType - The service constructor
	 * @param dependencies - An array of keys that match the constructor parameters by type and position
	 * @returns This builder, not a copy, with the updated registry type
	 * @remarks Register each dependency before you use its key in this method.
	 */
	addSingleton<K extends string, TCtor extends ServiceConstructor>(
		key: LiteralServiceKey<K>,
		serviceType: TCtor,
		...dependencies: DependencyArguments<
			TRegistry,
			ConstructorParameterTuples<TCtor>
		>
	): ContainerBuilder<AddToRegistry<TRegistry, K, ConstructedService<TCtor>>> {
		return this.addTypeSafe<K, ConstructedService<TCtor>>(
			key,
			serviceType,
			dependencies,
			new SingletonLifecycle(),
		);
	}

	/**
	 * Appends a scoped service under a multi-registration key.
	 * Multiple services can be registered under the same key and resolved together via `getAll()`.
	 * Cannot be mixed with `register*()` for the same key.
	 *
	 * @template K - One fixed string key for the multi-registration
	 * @template TCtor - The service constructor type
	 * @param key - One fixed string key for this group of services
	 * @param serviceType - The service constructor
	 * @param dependencies - An array of keys that match the constructor parameters by type and position
	 * @returns This builder, not a copy, with the updated registry type
	 * @remarks Register each dependency before you use its key in this method.
	 */
	addScoped<K extends string, TCtor extends ServiceConstructor>(
		key: LiteralServiceKey<K>,
		serviceType: TCtor,
		...dependencies: DependencyArguments<
			TRegistry,
			ConstructorParameterTuples<TCtor>
		>
	): ContainerBuilder<AddToRegistry<TRegistry, K, ConstructedService<TCtor>>> {
		return this.addTypeSafe<K, ConstructedService<TCtor>>(
			key,
			serviceType,
			dependencies,
			new ScopedLifecycle(),
		);
	}

	/**
	 * Appends a transient service under a multi-registration key.
	 * Multiple services can be registered under the same key and resolved together via `getAll()`.
	 * Cannot be mixed with `register*()` for the same key.
	 *
	 * @template K - One fixed string key for the multi-registration
	 * @template TCtor - The service constructor type
	 * @param key - One fixed string key for this group of services
	 * @param serviceType - The service constructor
	 * @param dependencies - An array of keys that match the constructor parameters by type and position
	 * @returns This builder, not a copy, with the updated registry type
	 * @remarks Register each dependency before you use its key in this method.
	 */
	addTransient<K extends string, TCtor extends ServiceConstructor>(
		key: LiteralServiceKey<K>,
		serviceType: TCtor,
		...dependencies: DependencyArguments<
			TRegistry,
			ConstructorParameterTuples<TCtor>
		>
	): ContainerBuilder<AddToRegistry<TRegistry, K, ConstructedService<TCtor>>> {
		return this.addTypeSafe<K, ConstructedService<TCtor>>(
			key,
			serviceType,
			dependencies,
			new TransientLifecycle(),
		);
	}

	/**
	 * Appends a factory-based singleton under a multi-registration key. The
	 * factory receives the resolved values of its dependency keys.
	 *
	 * The keys are declared dependencies. Validation and disposal order use
	 * them like constructor dependencies.
	 *
	 * @template K - The string key for the service
	 * @template TKeys - The dependency keys (inferred from the key array)
	 * @template T - The service type (inferred from factory return)
	 * @param key - The shared key for this group of services
	 * @param dependencies - Existing keys whose values the factory receives
	 * @param factory - Factory function that receives the values in key order
	 * @returns This builder, not a copy, with the updated registry type
	 */
	addSingletonFactory<
		K extends string,
		const TKeys extends readonly NamedKey<TRegistry>[],
		T,
	>(
		key: LiteralServiceKey<K> & RegisteredAbove<TRegistry, TKeys>,
		dependencies: TKeys | readonly FactoryDependencyKey<TRegistry>[],
		factory: InjectedFactory<TRegistry, TKeys, T>,
	): ContainerBuilder<AddToRegistry<TRegistry, K, ObservedFactoryValue<T>>>;
	/**
	 * Appends a factory-based singleton under a multi-registration key.
	 * Multiple services can be registered under the same key and resolved together via `getAll()`.
	 * Cannot be mixed with `register*()` for the same key.
	 *
	 * @template K - The string key for the multi-registration
	 * @template T - The service type (inferred from factory return)
	 * @template TFactory - The factory argument, so that a type error can name the keys of a key array
	 * @param key - The shared key for this group of services
	 * @param factory - Factory function that creates the service with type-safe container access
	 * @param dependencies - Existing keys that the factory resolves through its container
	 * @returns This builder, not a copy, with the updated registry type
	 */
	addSingletonFactory<K extends string, T, const TFactory = unknown>(
		key: LiteralServiceKey<K>,
		factory: CheckedFactory<TRegistry, T, TFactory>,
		...dependencies: FactoryDependencyKey<TRegistry>[]
	): ContainerBuilder<AddToRegistry<TRegistry, K, ObservedFactoryValue<T>>>;
	addSingletonFactory(
		key: string,
		factory: Factory<TRegistry, unknown> | readonly string[],
		...dependencies: unknown[]
	): ContainerBuilder<any> {
		return this.addFactoryTypeSafe(
			key,
			factory,
			dependencies,
			new SingletonLifecycle(),
		);
	}

	/**
	 * Appends a factory-based scoped service under a multi-registration key. The
	 * factory receives the resolved values of its dependency keys.
	 *
	 * The keys are declared dependencies. Validation and disposal order use
	 * them like constructor dependencies.
	 *
	 * @template K - The string key for the service
	 * @template TKeys - The dependency keys (inferred from the key array)
	 * @template T - The service type (inferred from factory return)
	 * @param key - The shared key for this group of services
	 * @param dependencies - Existing keys whose values the factory receives
	 * @param factory - Factory function that receives the values in key order
	 * @returns This builder, not a copy, with the updated registry type
	 */
	addScopedFactory<
		K extends string,
		const TKeys extends readonly NamedKey<TRegistry>[],
		T,
	>(
		key: LiteralServiceKey<K> & RegisteredAbove<TRegistry, TKeys>,
		dependencies: TKeys | readonly FactoryDependencyKey<TRegistry>[],
		factory: InjectedFactory<TRegistry, TKeys, T>,
	): ContainerBuilder<AddToRegistry<TRegistry, K, ObservedFactoryValue<T>>>;
	/**
	 * Appends a factory-based scoped service under a multi-registration key.
	 * Multiple services can be registered under the same key and resolved together via `getAll()`.
	 * Cannot be mixed with `register*()` for the same key.
	 *
	 * @template K - The string key for the multi-registration
	 * @template T - The service type (inferred from factory return)
	 * @template TFactory - The factory argument, so that a type error can name the keys of a key array
	 * @param key - The shared key for this group of services
	 * @param factory - Factory function that creates the service with type-safe container access
	 * @param dependencies - Existing keys that the factory resolves through its container
	 * @returns This builder, not a copy, with the updated registry type
	 */
	addScopedFactory<K extends string, T, const TFactory = unknown>(
		key: LiteralServiceKey<K>,
		factory: CheckedFactory<TRegistry, T, TFactory>,
		...dependencies: FactoryDependencyKey<TRegistry>[]
	): ContainerBuilder<AddToRegistry<TRegistry, K, ObservedFactoryValue<T>>>;
	addScopedFactory(
		key: string,
		factory: Factory<TRegistry, unknown> | readonly string[],
		...dependencies: unknown[]
	): ContainerBuilder<any> {
		return this.addFactoryTypeSafe(
			key,
			factory,
			dependencies,
			new ScopedLifecycle(),
		);
	}

	/**
	 * Appends a factory-based transient service under a multi-registration key. The
	 * factory receives the resolved values of its dependency keys.
	 *
	 * The keys are declared dependencies. Validation and disposal order use
	 * them like constructor dependencies.
	 *
	 * @template K - The string key for the service
	 * @template TKeys - The dependency keys (inferred from the key array)
	 * @template T - The service type (inferred from factory return)
	 * @param key - The shared key for this group of services
	 * @param dependencies - Existing keys whose values the factory receives
	 * @param factory - Factory function that receives the values in key order
	 * @returns This builder, not a copy, with the updated registry type
	 */
	addTransientFactory<
		K extends string,
		const TKeys extends readonly NamedKey<TRegistry>[],
		T,
	>(
		key: LiteralServiceKey<K> & RegisteredAbove<TRegistry, TKeys>,
		dependencies: TKeys | readonly FactoryDependencyKey<TRegistry>[],
		factory: InjectedFactory<TRegistry, TKeys, T>,
	): ContainerBuilder<AddToRegistry<TRegistry, K, T>>;
	/**
	 * Appends a factory-based transient service under a multi-registration key.
	 * Multiple services can be registered under the same key and resolved together via `getAll()`.
	 * Cannot be mixed with `register*()` for the same key.
	 *
	 * @template K - The string key for the multi-registration
	 * @template T - The service type (inferred from factory return)
	 * @template TFactory - The factory argument, so that a type error can name the keys of a key array
	 * @param key - The shared key for this group of services
	 * @param factory - Factory function that creates the service with type-safe container access
	 * @param dependencies - Existing keys that the factory resolves through its container
	 * @returns This builder, not a copy, with the updated registry type
	 */
	addTransientFactory<K extends string, T, const TFactory = unknown>(
		key: LiteralServiceKey<K>,
		factory: CheckedFactory<TRegistry, T, TFactory>,
		...dependencies: FactoryDependencyKey<TRegistry>[]
	): ContainerBuilder<AddToRegistry<TRegistry, K, T>>;
	addTransientFactory(
		key: string,
		factory: Factory<TRegistry, unknown> | readonly string[],
		...dependencies: unknown[]
	): ContainerBuilder<any> {
		return this.addFactoryTypeSafe(
			key,
			factory,
			dependencies,
			new TransientLifecycle(),
		);
	}

	// =================
	// MODULES
	// =================

	/**
	 * Runs a module on this builder and keeps the registrations above it.
	 *
	 * A module is a function that receives a builder with the exact registry
	 * that it needs, registers its services and returns that builder. This
	 * builder must have each key of that registry with a matching type.
	 *
	 * @template TModuleRegistry - The registry that the module returns
	 * @param module - The function that registers the services of the module
	 * @returns This builder, not a copy, with the services of the module in its
	 * registry type
	 * @throws {InvalidModuleError} If the module is not a function or does not
	 * return the builder that it received
	 * @throws {BuilderAlreadyBuiltError} If the builder has already been built
	 * @remarks Errors of the module, such as a `RegistrationConflictError`, pass
	 * through. The registrations that the module made before an error stay on
	 * the builder.
	 *
	 * @example
	 * ```typescript
	 * const bookingModule = (
	 *   builder: ContainerBuilder<{ logger: Logger; clock: Clock }>,
	 * ) => builder.registerSingleton('booking', Booking, ['logger', 'clock']);
	 *
	 * const container = new ContainerBuilder()
	 *   .registerSingleton('logger', Logger)
	 *   .registerSingleton('clock', Clock)
	 *   .include(bookingModule)
	 *   .build();
	 * ```
	 */
	include<TModuleRegistry extends ServiceRegistry>(
		module: (
			builder: ContainerBuilder<TRegistry>,
		) => ContainerBuilder<TModuleRegistry>,
	): ContainerBuilder<IncludedRegistry<TRegistry, TModuleRegistry>> {
		this.ensureNotBuilt();
		if (typeof module !== "function" || (module(this) as unknown) !== this) {
			throw new InvalidModuleError(
				"A module must be a function that returns the builder it received",
			);
		}
		return this as ContainerBuilder<any>;
	}

	// =================
	// BUILD METHOD
	// =================

	/**
	 * Builds the fully type-safe service container.
	 *
	 * @param options - Selects eager or deferred graph validation and an
	 * optional diagnostics listener
	 * @returns The configured root container with complete type inference
	 * @throws {InvalidBuildOptionsError} If an option has an unsupported value
	 * @throws {ContainerValidationError} If eager validation finds an invalid graph
	 * @throws {BuilderAlreadyBuiltError} If the builder has already been built
	 *
	 * @example
	 * ```typescript
	 * const container = new ContainerBuilder()
	 *   .registerSingleton('Logger', ConsoleLogger)
	 *   .registerSingletonFactory('Config', () => ({ env: 'dev' }))
	 *   .build();
	 *
	 * const logger = container.get('Logger'); // Type: ConsoleLogger
	 * const config = container.get('Config'); // Type: { env: string }
	 * ```
	 */
	build(options: ContainerBuildOptions = {}): RootServiceContainer<TRegistry> {
		this.ensureNotBuilt();

		const {
			validation,
			diagnostics,
			maxAsyncDisposalConcurrency,
			rootScopedServices,
		} = resolveBuildOptions(options);
		if (validation === "eager") {
			const issues = this.validate();
			if (issues.length > 0) {
				throw new ContainerValidationError(issues);
			}
		}

		this.markAsBuilt();

		diagnostics.containerBuilt(
			this.keyCount,
			this.registrationCount,
			validation,
		);
		return Container.createRoot<TRegistry>(
			new ServiceCatalog(
				this.registrations,
				this.multiRegistrations,
				this.registrationOrder,
				diagnostics,
			),
			{
				diagnostics,
				maxAsyncDisposalConcurrency,
				scopeRequired: rootScopedServices === "reject",
			},
		) as unknown as RootServiceContainer<TRegistry>;
	}

	// =================
	// INTERNAL HELPERS
	// =================

	/**
	 * Internal method to handle type-safe service registration.
	 * @private
	 */
	private registerTypeSafe<K extends string, T, TRegistered = T>(
		key: K,
		configurator: (registrar: TypeSafeRegistrar<TRegistry, T>) => void,
		lifecycle: ConfigurableServiceLifecycle,
	): ContainerBuilder<TRegistry & Record<K, TRegistered>> {
		this.ensureNotBuilt();

		// The key comes first, so an invalid key is reported as such.
		this.validateServiceName(key);
		const registrar = new TypeSafeRegistrarImpl<TRegistry, T>(key);
		configurator(registrar);

		const serviceWrapper = registrar.build(lifecycle);
		this.registerService(key, serviceWrapper);

		// Return this instance with updated type (cast)
		return this as unknown as ContainerBuilder<
			TRegistry & Record<K, TRegistered>
		>;
	}

	/**
	 * Internal helper for constructor-based multi-registration.
	 * @private
	 */
	private addTypeSafe<K extends string, T>(
		key: K,
		serviceType: new (...args: any[]) => T,
		dependencies: unknown[],
		lifecycle: ConfigurableServiceLifecycle,
	): ContainerBuilder<AddToRegistry<TRegistry, K, T>> {
		this.ensureNotBuilt();

		this.validateMultiServiceName(key);
		const registrar = new TypeSafeRegistrarImpl<TRegistry, T>(key);
		registrar.useType(serviceType, ...dependencies);
		const serviceWrapper = registrar.build(lifecycle);
		this.addMultiService(key, serviceWrapper);

		return this as unknown as ContainerBuilder<AddToRegistry<TRegistry, K, T>>;
	}

	/**
	 * Internal helper for factory-based multi-registration.
	 * @private
	 */
	private addFactoryTypeSafe(
		key: string,
		factory: Factory<TRegistry, unknown> | readonly string[],
		dependencies: unknown[],
		lifecycle: ConfigurableServiceLifecycle,
	): ContainerBuilder<any> {
		this.ensureNotBuilt();

		this.validateMultiServiceName(key);
		const registrar = new TypeSafeRegistrarImpl<TRegistry, unknown>(key);
		registrar.useFactory(factory, ...dependencies);
		const serviceWrapper = registrar.build(lifecycle);
		this.addMultiService(key, serviceWrapper);

		return this;
	}
}
