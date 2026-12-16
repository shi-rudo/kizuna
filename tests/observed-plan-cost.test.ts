import { describe, expect, it } from "vitest";
import {
	createDisposalPlan,
	type DisposalNode,
} from "../src/core/services/disposal-order";

/**
 * Each lookup that a creation makes for the first time discards the disposal
 * plan, so a warm-up builds it again after each new lookup. Measured on
 * 2026-12-16 for one build of each plan below:
 *
 * - 4,000 singletons with 5 lookups each: about 2.2 s when the plan searched
 *   the graph once per lookup, about 14 ms after the change, and about 20 ms
 *   with coverage.
 * - 8,000 singletons that each form a cycle with a transient above a long
 *   chain: about 4 s before, about 2 s when only the search left the cycle,
 *   about 23 ms after the change, and about 38 ms with coverage.
 *
 * The bound leaves room for slow machines and coverage on both sides.
 * Under heavy outside load, a single build took up to 450 ms once.
 */
const planBoundMs = 250;

const node = (
	name: string,
	lifetime: string,
	observed: string[],
): DisposalNode => ({
	getName: () => name,
	getDependencies: () => [],
	getLifetime: () => lifetime,
	observed,
});

/**
 * The fastest of three builds, so that a moment in which other processes
 * hold the CPU does not fail the test. A regression makes every build slow.
 */
const buildTime = (nodes: readonly DisposalNode[]): number => {
	let fastest = Number.POSITIVE_INFINITY;
	for (let build = 0; build < 3; build++) {
		const started = performance.now();
		createDisposalPlan(nodes);
		fastest = Math.min(fastest, performance.now() - started);
	}
	return fastest;
};

describe("the cost of a disposal plan with many lookups", () => {
	it("stays within its bound for a long chain of lookups", () => {
		const nodes = Array.from({ length: 4_000 }, (_, index) =>
			node(
				`s${index}`,
				"singleton",
				Array.from(
					{ length: Math.min(index, 5) },
					(_lookupSlot, lookup) => `s${index - 1 - lookup}`,
				),
			),
		);

		expect(buildTime(nodes)).toBeLessThan(planBoundMs);
	});

	it("stays within its bound for many small cycles above a long chain", () => {
		const nodes = Array.from({ length: 8_000 }, (_, index) => [
			node(`t${index}`, "transient", [`s${index}`]),
			node(
				`s${index}`,
				"singleton",
				index > 0 ? [`t${index}`, `s${index - 1}`] : [`t${index}`],
			),
		]).flat();

		expect(buildTime(nodes)).toBeLessThan(planBoundMs);
	});
});
