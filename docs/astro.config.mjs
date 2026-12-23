import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";
import starlightLinksValidator from "starlight-links-validator";

// The site is served from a subpath. A link between pages must start with
// /kizuna/, and the links validator fails the build when one does not.
export default defineConfig({
	site: "https://shi-rudo.github.io",
	base: "/kizuna",
	integrations: [
		starlight({
			title: "Kizuna 絆",
			description:
				"A dependency injection container for TypeScript and JavaScript.",
			customCss: ["./src/styles/custom.css"],
			social: [
				{
					icon: "github",
					label: "GitHub",
					href: "https://github.com/shi-rudo/kizuna",
				},
			],
			editLink: {
				baseUrl: "https://github.com/shi-rudo/kizuna/edit/main/docs/",
			},
			sidebar: [
				{ label: "Start", items: ["quick-start"] },
				{
					label: "Concepts",
					items: [
						"concepts/why-dependency-injection",
						"concepts/service-lifetimes",
						"concepts/anti-patterns",
					],
				},
				{
					label: "Guides",
					items: [
						"guides/service-registration",
						"guides/factories",
						"guides/scopes",
						"guides/disposal",
						"guides/validation",
						"guides/multiple-implementations",
						"guides/modules-and-containers",
						"guides/testing",
						"guides/concurrency",
						"guides/runtimes",
					],
				},
				{
					label: "Reference",
					items: ["reference/api", "reference/errors", "reference/diagnostics"],
				},
			],
			plugins: [starlightLinksValidator()],
		}),
	],
});
