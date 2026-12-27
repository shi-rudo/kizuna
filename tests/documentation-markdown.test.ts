import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { type Page, toLlmsTxt, toMarkdown } from "../docs/src/markdown.mjs";
import { sidebar } from "../docs/src/sidebar.mjs";

const root = fileURLToPath(
	new URL("../docs/src/content/docs", import.meta.url),
);

const pages: Page[] = readdirSync(root, { recursive: true, encoding: "utf8" })
	.map((file) => file.replaceAll("\\", "/"))
	.filter((file) => /\.mdx?$/.test(file) && file !== "index.mdx")
	.map((file) => {
		const text = readFileSync(join(root, file), "utf8");
		const [, matter = "", body = ""] =
			/^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text) ?? [];
		const field = (name: string) =>
			new RegExp(`^${name}: (.+)$`, "m").exec(matter)?.[1] ?? "";
		return {
			id: file.replace(/\.mdx?$/, ""),
			title: field("title"),
			description: field("description"),
			body,
			mdx: file.endsWith(".mdx"),
		};
	});

const page = (body: string, mdx = true): Page => ({
	id: "page",
	title: "Page",
	description: "A page.",
	body,
	mdx,
});
const heading = "# Page\n\n> A page.\n\n";

describe("the Markdown files of the documentation", () => {
	it.each(
		pages.filter(({ mdx }) => !mdx),
	)("keep the whole text of $id", (source) => {
		const markdown = toMarkdown(source);
		const withSiteLinks = markdown.replace(
			/\]\(https:\/\/shi-rudo\.github\.io\/kizuna\/([^)#]+)\.md(#[^)]*)?\)/g,
			(_link, id: string, hash = "") => `](/kizuna/${id}/${hash})`,
		);

		const body = source.body
			.trim()
			.replace(/^:::[a-z]+\[(.+)\]\{.+\}$/gm, "**$1**\n")
			.replace(/\n:::$/gm, "");

		expect(withSiteLinks).toBe(
			`# ${source.title}\n\n> ${source.description}\n\n${body}\n`,
		);
	});

	it.each(
		pages.filter(({ mdx }) => mdx),
	)("keep the text of $id and remove only components and imports", (source) => {
		const lines = (text: string) =>
			text.split("\n").filter((line) => line.trim() !== "");
		const markdown = lines(toMarkdown(source));
		const removed = lines(source.body).filter(
			(line) => !markdown.includes(line) && !line.includes("](/kizuna/"),
		);

		expect(removed.length).toBeGreaterThan(0);
		expect(
			removed.filter(
				(line) =>
					!/^<\/?(Tabs|TabItem)\b.*>$|^import .* from '@astrojs\//.test(line),
			),
		).toEqual([]);
	});

	it("keep the word import in a sentence and imports in code", () => {
		const text = [
			"The file has an error, so its",
			"import rolls the transaction back.",
			"",
			"```typescript",
			"import { a } from 'a';",
			"```",
		].join("\n");

		expect(toMarkdown(page(`import { Tabs } from 'x';\n\n${text}`))).toBe(
			`${heading}${text}\n`,
		);
	});

	it("show the label of each tab", () => {
		const body =
			'<Tabs>\n<TabItem label="npm">\n\nOne\n\n</TabItem>\n<TabItem label="Bun">\n\nTwo\n\n</TabItem>\n</Tabs>\n\nEnd';

		expect(toMarkdown(page(body))).toBe(
			`${heading}**npm**\n\nOne\n\n**Bun**\n\nTwo\n\nEnd\n`,
		);
	});

	it("show the label of each box, but keep the characters inside code", () => {
		const body =
			':::danger[Wrong]{icon="error"}\nOne\n:::\n\n:::note\nTwo\n:::\n\n```md\n:::note\n:::\n```';

		expect(toMarkdown(page(body, false))).toBe(
			`${heading}**Wrong**\n\nOne\n\n**Note**\n\nTwo\n\n\`\`\`md\n:::note\n:::\n\`\`\`\n`,
		);
	});

	it("link to other Markdown files, but not inside code", () => {
		const link = "[Scopes](/kizuna/guides/scopes/#streams)";

		expect(toMarkdown(page(`${link}\n\n~~~md\n${link}\n~~~`, false))).toBe(
			`${heading}[Scopes](https://shi-rudo.github.io/kizuna/guides/scopes.md#streams)\n\n~~~md\n${link}\n~~~\n`,
		);
	});

	it.each([
		"<Card title='x' />",
		"{value}",
		"Text\n\nexport const a = {};",
		":::note[Label",
	])("reject the unknown syntax %j", (body) => {
		expect(() => toMarkdown(page(body))).toThrow("no Markdown for the line");
	});
});

describe("llms.txt", () => {
	it("lists every page with its description", () => {
		const text = toLlmsTxt(sidebar, pages);

		expect(text).toMatch(/^# Kizuna\n\n> .+\n/);
		for (const { id, title, description } of pages) {
			expect(text).toContain(
				`- [${title}](https://shi-rudo.github.io/kizuna/${id}.md): ${description}\n`,
			);
		}
	});

	it("rejects a page that the sidebar does not name, and the reverse", () => {
		const groups = [{ label: "Start", items: ["page"] }];

		expect(() => toLlmsTxt(groups, [])).toThrow("missing page: page");
		expect(() => toLlmsTxt([], [page("Text")])).toThrow(
			"Not in the sidebar: page",
		);
	});
});
