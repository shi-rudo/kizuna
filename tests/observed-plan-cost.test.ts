import { describe, expect, it } from "vitest";
import { ContainerBuilder } from "../src";

/**
 * Each lookup that a creation makes for the first time discards the disposal
 * plan, so a warm-up rebuilds it once per new lookup. Measured on 2026-12-16:
 *
 * - 600 singletons with 5 lookups each: about 7.9 s when every rebuild
 *   searched the graph once per lookup, about 0.2 s after the change, and
 *   about 0.4 s with coverage.
 * - 800 singletons that each form a cycle with a transient: about 5.8 s when
 *   the search left the cycle, about 0.5 s after the change, and about 0.9 s
 *   with coverage.
 *
 * The bound leaves room for slow machines on both sides.
 */
const warmUpBoundMs = 3_000;

describe("the cost of the disposal plan during a warm-up", () => {
	it("stays within its bound when each request creates a singleton with lookups", async () => {
		const services = 600;
		const lookups = 5;
		let builder = new ContainerBuilder().registerSingletonFactory(
			"s0",
			() => ({}),
		);
		for (let index = 1; index < services; index++) {
			builder = builder.registerSingletonFactory(`s${index}`, (current) => {
				for (
					let lookup = Math.max(0, index - lookups);
					lookup < index;
					lookup++
				) {
					current.get(`s${lookup}`);
				}
				return {};
			});
		}
		const container = builder
			.registerScopedFactory("request", () => ({
				async [Symbol.asyncDispose]() {},
			}))
			.build({ validation: "deferred" });
		const started = performance.now();

		for (let index = 0; index < services; index++) {
			const scope = container.startScope();
			scope.get("request");
			scope.get(`s${index}`);
			await scope.disposeAsync();
		}

		expect(performance.now() - started).toBeLessThan(warmUpBoundMs);
	});

	it("stays within its bound when each singleton forms a small cycle with a transient above a long chain", async () => {
		const services = 800;
		let lookBack = false;
		let builder = new ContainerBuilder();
		for (let index = 0; index < services; index++) {
			builder = builder
				.registerTransientFactory(`t${index}`, (current) => {
					if (lookBack) {
						current.get(`s${index}`);
					}
					return {};
				})
				.registerSingletonFactory(`s${index}`, (current) => {
					current.get(`t${index}`);
					if (index > 0) {
						current.get(`s${index - 1}`);
					}
					return {};
				});
		}
		const container = builder
			.registerScopedFactory("request", () => ({
				async [Symbol.asyncDispose]() {},
			}))
			.build({ validation: "deferred" });
		const started = performance.now();

		for (let index = 0; index < services; index++) {
			const scope = container.startScope();
			scope.get("request");
			scope.get(`s${index}`);
			lookBack = true;
			scope.get(`t${index}`);
			lookBack = false;
			await scope.disposeAsync();
		}

		expect(performance.now() - started).toBeLessThan(warmUpBoundMs);
	});
});
