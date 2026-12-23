import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		globals: true,
		environment: "node",
		// Some tests start a compiler or a runtime, which takes more than the
		// default 5 s on a busy CI runner.
		testTimeout: 30_000,
		coverage: {
			provider: "v8",
			reporter: ["text", "html", "lcov", "json", "json-summary"],
			include: ["src/**/*.ts"],
			exclude: [
				"src/index.ts",
				"src/api/index.ts",
				"src/core/index.ts",
				"src/api/contracts/interfaces.ts",
				"src/api/contracts/types.ts",
				"src/api/literal-service-key.ts",
			],
			// The thresholds follow the risk of each part. The thresholds of a pattern
			// apply to all files of the pattern together.
			thresholds: {
				statements: 96,
				branches: 90,
				functions: 99,
				lines: 96,
				// Lifecycles decide when a value is created, cached, closed, and disposed,
				// so each line and branch stays covered.
				"src/core/scopes/**": { 100: true },
				// Disposal order, ownership, and cleanup hooks. The function threshold for
				// all files applies here too.
				"src/core/services/**": { statements: 95, branches: 85, lines: 95 },
			},
		},
	},
});
