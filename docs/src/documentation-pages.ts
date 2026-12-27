import { getCollection } from "astro:content";
import type { Page } from "./markdown.mjs";

/** Returns all pages except the start page, which only links to them. */
export async function documentationPages(): Promise<Page[]> {
	const entries = await getCollection("docs", ({ id }) => id !== "index");

	return entries.map(({ id, data, body, filePath }) => {
		if (!data.description || !body) {
			throw new Error(`${id} needs a description and a text.`);
		}
		return {
			id,
			title: data.title,
			description: data.description,
			body,
			mdx: filePath?.endsWith(".mdx") ?? false,
		};
	});
}
