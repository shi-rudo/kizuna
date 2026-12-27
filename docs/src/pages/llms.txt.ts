import type { APIRoute } from "astro";
import { documentationPages } from "../documentation-pages";
import { toLlmsTxt } from "../markdown.mjs";
import { sidebar } from "../sidebar.mjs";

export const GET: APIRoute = async () =>
	new Response(toLlmsTxt(sidebar, await documentationPages()), {
		headers: { "Content-Type": "text/plain; charset=utf-8" },
	});
