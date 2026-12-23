import type {
	Factory,
	ServiceRegistry,
	TypeSafeRegistrar,
} from "../../api/contracts/types.js";
import type {
	ConfigurableServiceLifecycle,
	ServiceBuilder,
} from "../contracts.js";
import { InvalidRegistrationError, InvalidServiceKeyError } from "../errors.js";
import { markConstructed } from "../services/async-dispose.js";
import { ServiceWrapper } from "../services/service-wrapper.js";

/**
 * Implementation of TypeSafeRegistrar that creates ServiceWrapper instances.
 * This replaces the complex ServiceBuilderFactory for the new type-safe API.
 */
export class TypeSafeRegistrarImpl<TRegistry extends ServiceRegistry, T>
	implements TypeSafeRegistrar<TRegistry, T>, ServiceBuilder
{
	private readonly serviceName: string;
	private factory?: (...args: any[]) => any;
	private dependencies: string[] = [];
	private injects = false;

	constructor(serviceName: string) {
		this.serviceName = serviceName;
	}

	useType<TCtor extends new (...args: any[]) => T>(
		constructorType: TCtor,
		...dependencies: unknown[]
	): void {
		if (typeof constructorType !== "function") {
			throw new InvalidRegistrationError(
				this.serviceName,
				`Service '${this.serviceName}' needs a class`,
			);
		}
		const [keys = []] = dependencies;
		if (!Array.isArray(keys) || dependencies.length > 1) {
			throw new InvalidRegistrationError(
				this.serviceName,
				`Service '${this.serviceName}' needs its dependency keys in one array`,
			);
		}
		this.useFactory(keys, (...args: any[]) =>
			markConstructed(new constructorType(...args), constructorType),
		);
	}

	useFactory(
		factory: Factory<TRegistry, T> | readonly string[],
		...dependencies: unknown[]
	): void {
		// A key array first means that the factory receives the resolved values.
		const injects = Array.isArray(factory);
		if (injects && dependencies.length !== 1) {
			throw new InvalidRegistrationError(
				this.serviceName,
				`Service '${this.serviceName}' needs one factory function after its dependency keys`,
			);
		}
		this.dependencies = this.validateDependencies(
			injects ? factory : dependencies,
		);
		this.factory = (injects ? dependencies[0] : factory) as (
			...args: any[]
		) => any;
		this.injects = injects;
	}

	build(lifecycleManager: ConfigurableServiceLifecycle): ServiceWrapper {
		if (typeof this.factory !== "function") {
			throw new InvalidRegistrationError(
				this.serviceName,
				`Service '${this.serviceName}' needs a factory function`,
			);
		}

		lifecycleManager.setFactory(this.factory);
		return new ServiceWrapper(
			this.serviceName,
			lifecycleManager,
			this.dependencies,
			this.injects,
		);
	}

	private validateDependencies(dependencies: readonly unknown[]): string[] {
		// map() skips a hole in the array. The copy turns it into undefined.
		return [...dependencies].map((dependency, index) => {
			if (typeof dependency !== "string" || dependency.trim() === "") {
				throw new InvalidServiceKeyError(
					dependency,
					`Dependency at index ${index} for service '${String(this.serviceName)}' must be a non-empty string`,
				);
			}
			return dependency;
		});
	}
}
