// @ts-check
/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
	testRunner: "vitest",
	// The TypeScript 7 compiler has no JavaScript API. The sandbox needs no rewritten tsconfig.
	tsconfigFile: "tsconfig.none.json",
	plugins: ["@stryker-mutator/vitest-runner"],
	vitest: { configFile: "vitest.mutation.config.ts" },
	coverageAnalysis: "perTest",
	mutate: [
		"src/**/*.ts",
		"!src/index.ts",
		"!src/api/index.ts",
		"!src/core/index.ts",
		"!src/api/contracts/**",
		"!src/api/literal-service-key.ts",
	],
	ignorePatterns: [".beads", "coverage", "reports"],
	reporters: ["clear-text", "json", "html", "progress"],
	jsonReporter: { fileName: "reports/mutation/mutation.json" },
	htmlReporter: { fileName: "reports/mutation/mutation.html" },
	concurrency: 8,
	timeoutMS: 20000,
	thresholds: { high: 90, low: 80, break: null },
};
