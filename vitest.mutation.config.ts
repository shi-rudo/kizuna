import { defineConfig, mergeConfig } from "vitest/config";
import base from "./vitest.config";

// The mutation run changes src/. Tests that read dist/ or only check types cannot see a mutant.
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
			],
		},
	}),
);
