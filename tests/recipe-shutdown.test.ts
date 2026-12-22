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
		const readme = readFileSync(join(repositoryRoot, "README.md"), "utf8");
		const recipes = [
			...`${readme}${skill}`.matchAll(/```typescript\s*\n([\s\S]*?)```/g),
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

	it("starts the NestJS deadline at the signal", () => {
		const bootstrap = [...skill.matchAll(/```typescript\s*\n([\s\S]*?)```/g)]
			.map((match) => match[1] ?? "")
			.find((block) => block.includes("app.enableShutdownHooks("));

		expect(bootstrap).toMatch(/process\.once\('SIGTERM'[\s\S]*setTimeout\(/);
	});
});
