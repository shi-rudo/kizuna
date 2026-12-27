import { defineRouteMiddleware } from "@astrojs/starlight/route-data";
import { markdownUrl, siteUrl } from "./markdown.mjs";
import { sidebar } from "./sidebar.mjs";

const pages = new Set(sidebar.flatMap(({ items }) => items));

/** Names the Markdown file of a page and llms.txt in the head of the page. */
export const onRequest = defineRouteMiddleware(({ locals }) => {
	const { head, id } = locals.starlightRoute;

	if (pages.has(id)) {
		head.push({
			tag: "link",
			attrs: { rel: "alternate", type: "text/markdown", href: markdownUrl(id) },
		});
	}
	head.push({
		tag: "link",
		attrs: { rel: "describedby", type: "text/plain", href: `${siteUrl}llms.txt` },
	});
});
