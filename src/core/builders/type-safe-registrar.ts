import type {
	Factory,
	ServiceRegistry,
	TypeSafeRegistrar,
} from "../../api/contracts/types.js";
import type {
	ConfigurableServiceLifecycle,
	ServiceBuilder,
} from "../contracts.js";
import { InvalidServiceKeyError } from "../errors.js";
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
		...dependencies: string[]
	): void {
		this.useFactory(
			dependencies,
			(...args: any[]) => new constructorType(...args),
		);
	}

	useFactory(
		factory: Factory<TRegistry, T> | readonly string[],
		...dependencies: unknown[]
	): void {
		// A key array first means that the factory receives the resolved values.
		const injects = Array.isArray(factory);
		if (
			injects &&
			(dependencies.length !== 1 || typeof dependencies[0] !== "function")
		) {
			throw new TypeError(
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
		if (!this.factory) {
			throw new Error(
				`No factory configured for service '${this.serviceName}'`,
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
		return dependencies.map((dependency, index) => {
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
