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
	it("starts the NestJS deadline at the signal", () => {
		const bootstrap = [...skill.matchAll(/```typescript\s*\n([\s\S]*?)```/g)]
			.map((match) => match[1] ?? "")
			.find((block) => block.includes("app.enableShutdownHooks("));

		expect(bootstrap).toMatch(/process\.once\('SIGTERM'[\s\S]*setTimeout\(/);
	});
});
