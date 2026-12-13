import {
	BuilderAlreadyBuiltError,
	InvalidServiceKeyError,
	RegistrationConflictError,
} from "../core/errors.js";
import type { ServiceWrapper } from "../core/services/service-wrapper.js";
import { validateRegistrationGraph } from "./registration-graph.js";
import { createRegistrationSnapshots } from "./registration-snapshots.js";
import type { ValidationIssue } from "./validation.js";

/**
 * Base class for container builders that provides shared functionality
 * for service registration, validation, and lifecycle management.
 *
 * @internal
 */
export abstract class BaseContainerBuilder {
	protected readonly registrations: Map<string, ServiceWrapper> = new Map();
	protected readonly multiRegistrations: Map<string, ServiceWrapper[]> =
		new Map();
	protected readonly registrationOrder: ServiceWrapper[] = [];
	protected readonly registrationNames: Set<string> = new Set();
	protected isBuilt: boolean = false;

	/**
	 * Checks if a service is registered.
	 * @param {string} serviceName - The registered string key
	 * @returns {boolean} True if the service is registered, false otherwise
	 */
	isRegistered(serviceName: string): boolean {
		return this.registrationNames.has(serviceName);
	}

	/**
	 * Gets the number of registered keys. A multi-registration key counts once.
	 * @returns {number} The number of distinct keys
	 */
	get keyCount(): number {
		return this.registrationNames.size;
	}

	/**
	 * Gets the number of registrations. Each `add*()` call counts separately.
	 * @returns {number} The number of registrations
	 */
	get registrationCount(): number {
		return this.registrationOrder.length;
	}

	/**
	 * Gets all registered service names.
	 * @returns {string[]} Array of registered service names
	 */
	getRegisteredServiceNames(): string[] {
		return Array.from(this.registrationNames);
	}

	/**
	 * Validates all service registrations for potential issues.
	 * @returns Immutable machine-readable validation issues
	 */
	validate(): readonly ValidationIssue[] {
		const snapshots = createRegistrationSnapshots(
			this.registrations,
			this.multiRegistrations,
		);
		return validateRegistrationGraph(snapshots);
	}

	/**
	 * Validates a service name.
	 * @protected
	 * @param {string} serviceName - The name to validate
	 * @throws {Error} If the service name is invalid
	 */
	protected validateServiceName(serviceName: string): void {
		this.ensureValidServiceName(serviceName);

		if (this.multiRegistrations.has(serviceName)) {
			throw new RegistrationConflictError(serviceName, "multi", "single");
		}

		if (this.registrationNames.has(serviceName)) {
			throw new RegistrationConflictError(serviceName, "single", "single");
		}
	}

	/**
	 * Validates the key of a multi-registration. A key of a single
	 * registration cannot take one.
	 * @protected
	 */
	protected validateMultiServiceName(serviceName: string): void {
		this.ensureValidServiceName(serviceName);

		if (this.registrations.has(serviceName)) {
			throw new RegistrationConflictError(serviceName, "single", "multi");
		}
	}

	/**
	 * Ensures a service name is a non-empty string.
	 * @private
	 * @throws {Error} If the service name is invalid
	 */
	private ensureValidServiceName(serviceName: string): void {
		if (
			!serviceName ||
			typeof serviceName !== "string" ||
			serviceName.trim() === ""
		) {
			throw new InvalidServiceKeyError(
				serviceName,
				"Service registration must have a valid name",
			);
		}
	}

	/**
	 * Registers a service with the given name and resolver.
	 * @protected
	 * @param {string} serviceName - The name of the service
	 * @param {ServiceWrapper} resolver - The service wrapper
	 */
	protected registerService(
		serviceName: string,
		resolver: ServiceWrapper,
	): void {
		this.registrations.set(serviceName, resolver);
		this.registrationOrder.push(resolver);
		this.registrationNames.add(serviceName);
	}

	/**
	 * Appends a service wrapper to the multi-registration list for the given key.
	 * The caller checks the key first with `validateMultiServiceName()`.
	 * @protected
	 * @param {string} serviceName - The key for the multi-registration
	 * @param {ServiceWrapper} resolver - The service wrapper to append
	 */
	protected addMultiService(
		serviceName: string,
		resolver: ServiceWrapper,
	): void {
		const existing = this.multiRegistrations.get(serviceName);
		if (existing) {
			existing.push(resolver);
		} else {
			this.multiRegistrations.set(serviceName, [resolver]);
		}
		this.registrationOrder.push(resolver);
		this.registrationNames.add(serviceName);
	}

	/**
	 * Ensures the builder has not been built yet.
	 * @protected
	 * @throws {Error} If the builder has already been built
	 */
	protected ensureNotBuilt(): void {
		if (this.isBuilt) {
			throw new BuilderAlreadyBuiltError();
		}
	}

	/**
	 * Marks the builder as built to prevent further modifications.
	 * @protected
	 */
	protected markAsBuilt(): void {
		this.isBuilt = true;
	}
}
