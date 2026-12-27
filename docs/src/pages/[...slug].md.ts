import type { APIRoute, GetStaticPaths } from "astro";
import { documentationPages } from "../documentation-pages";
import { type Page, toMarkdown } from "../markdown.mjs";

export const getStaticPaths = (async () =>
	(await documentationPages()).map((page) => ({
		params: { slug: page.id },
		props: { page },
	}))) satisfies GetStaticPaths;

export const GET: APIRoute<{ page: Page }> = ({ props }) =>
	new Response(toMarkdown(props.page), {
		headers: { "Content-Type": "text/markdown; charset=utf-8" },
	});
