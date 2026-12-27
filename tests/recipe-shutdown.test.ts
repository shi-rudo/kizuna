import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const skill = readFileSync(
	join(repositoryRoot, "skills/kizuna/references/scoping-and-middleware.md"),
	"utf8",
);

describe("the shutdown recipes", () => {
	it("drains before it disposes the root, and closes no socket then", () => {
		const page = readFileSync(
			join(repositoryRoot, "docs/src/content/docs/guides/scopes.md"),
			"utf8",
		);
		const recipes = [
			...`${page}${skill}`.matchAll(/```typescript\s*\n([\s\S]*?)```/g),
		]
			.map((match) => match[1] ?? "")
			.filter((block) => /server\.close\(|fastify\.close\(/.test(block));

		expect(recipes).toHaveLength(3);
		for (const recipe of recipes) {
			const drain = recipe.indexOf("await drain(");
			expect(drain).toBeGreaterThan(-1);
			expect(recipe.indexOf("disposeAsync(", drain)).toBeGreaterThan(drain);
			expect(recipe).not.toContain("closeIdleConnections()");
		}
	});

	// Otherwise clients that reuse their connections keep the drain waiting until
	// the deadline. tests/integration/graceful-shutdown.test.ts shows the effect.
	it("ends the reuse of open connections before it closes the Express server", () => {
		const files = [
			"docs/src/content/docs/guides/scopes.md",
			"skills/kizuna/references/scoping-and-middleware.md",
		];
		for (const file of files) {
			const text = readFileSync(join(repositoryRoot, file), "utf8");
			const recipe = [...text.matchAll(/```typescript\s*\n([\s\S]*?)```/g)]
				.map((match) => match[1] ?? "")
				.find((block) => block.includes("server.close();"));

			expect(recipe, file).toMatch(
				/server\.prependListener\('request'[\s\S]*'Connection', 'close'[\s\S]*server\.close\(\);/,
			);
		}
	});

	it("starts the NestJS deadline at the signal", () => {
		const bootstrap = [...skill.matchAll(/```typescript\s*\n([\s\S]*?)```/g)]
			.map((match) => match[1] ?? "")
			.find((block) => block.includes("app.enableShutdownHooks("));

		expect(bootstrap).toMatch(/process\.once\('SIGTERM'[\s\S]*setTimeout\(/);
	});
});
