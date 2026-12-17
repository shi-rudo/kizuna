import { defineConfig, mergeConfig } from "vitest/config";
import base from "./vitest.config";

// The mutation run changes src/ inside the test process. Tests that read dist/,
// build a bundle, check only types, or need Bun and PostgreSQL cannot see a
// mutant. Child processes that tests start also import dist/. A test that
// measures time would turn the load of the run into timeouts of other mutants.
export default mergeConfig(
	base,
	defineConfig({
		test: {
			exclude: [
				"**/node_modules/**",
				"tests/integration/**",
				"tests/edge-compat.test.ts",
				"tests/package-contents.test.ts",
				"tests/tree-shaking.test.ts",
				"tests/lifecycle-soak.test.ts",
				"tests/large-declared-graph-type-cost.test.ts",
				"tests/builder-module-chain.test.ts",
				"tests/observed-plan-cost.test.ts",
				"tests/forward-key-messages.test.ts",
				"tests/key-completions.test.ts",
			],
		},
	}),
);
