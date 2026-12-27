/** A documentation page as it stands in src/content/docs. */
export interface Page {
	/** The path without the extension, for example "guides/scopes". */
	id: string;
	title: string;
	description: string;
	/** The text below the frontmatter. */
	body: string;
	/** An .mdx page can contain imports and components. */
	mdx: boolean;
}

/** The address of the site with a slash at the end. */
export const siteUrl = "https://shi-rudo.github.io/kizuna/";

export const markdownUrl = (id: string): string => `${siteUrl}${id}.md`;

/**
 * Returns the page as Markdown without site-specific syntax. Code blocks stay
 * unchanged. An unknown component throws, so that no text gets lost unseen.
 */
export function toMarkdown(page: Page): string {
	const lines: string[] = [];
	let fence: string | undefined;
	let beforeText = true;

	for (const line of page.body.trim().split("\n")) {
		const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
		if (fence !== undefined) {
			lines.push(line);
			// A fence ends with at least as many of the same characters.
			if (marker?.startsWith(fence) && line.trim() === marker) {
				fence = undefined;
			}
			continue;
		}
		if (marker) {
			fence = marker;
			beforeText = false;
			lines.push(line);
			continue;
		}
		if (page.mdx) {
			// Imports stand only above the text. The word can also be in a sentence.
			if (beforeText && /^import .+ from (['"]).+\1;?$/.test(line)) continue;
			if (/^<\/?Tabs\b[^>]*>$|^<\/TabItem>$/.test(line)) continue;
			const tab = /^<TabItem label="([^"]+)">$/.exec(line)?.[1];
			if (tab) {
				lines.push(`**${tab}**`);
				continue;
			}
			if (/^\s*(<|\{|(import|export)\s.*[{'"])/.test(line)) {
				throw new Error(`${page.id}: no Markdown for the line: ${line}`);
			}
		}
		if (line.trim() !== "") beforeText = false;
		// A removed line leaves two empty lines.
		else if (page.mdx && (lines.at(-1) ?? "").trim() === "") continue;
		lines.push(withMarkdownLinks(line));
	}

	return `# ${page.title}\n\n> ${page.description}\n\n${lines.join("\n")}\n`;
}

/** Points the links between pages to the Markdown files. */
const withMarkdownLinks = (line: string): string =>
	line.replace(
		/\]\(\/kizuna\/([^)#]*?)\/?(#[^)]*)?\)/g,
		(_link, id: string, hash = "") =>
			`](${id ? markdownUrl(id) : siteUrl}${hash})`,
	);

interface Group {
	label: string;
	items: string[];
}

/** Returns llms.txt, the overview that https://llmstxt.org describes. */
export function toLlmsTxt(groups: Group[], pages: Page[]): string {
	const byId = new Map(pages.map((page) => [page.id, page]));
	const sections = groups.map(({ label, items }) => {
		const links = items.map((id) => {
			const page = byId.get(id);
			if (!page) throw new Error(`The sidebar names a missing page: ${id}`);
			byId.delete(id);
			return `- [${page.title}](${markdownUrl(id)}): ${page.description}`;
		});
		return `## ${label}\n\n${links.join("\n")}\n`;
	});
	if (byId.size > 0) {
		throw new Error(`Not in the sidebar: ${[...byId.keys()].join(", ")}`);
	}

	return `# Kizuna

> A dependency injection container for TypeScript and JavaScript.

The npm package is \`@shirudo/kizuna\`. It needs TypeScript 5.2 or newer.

${sections.join("\n")}
## Optional

- [Examples](https://github.com/shi-rudo/kizuna/tree/main/examples): Complete programs in the repository.
- [Changelog](https://github.com/shi-rudo/kizuna/blob/main/CHANGELOG.md): The changes of each version.
`;
}
