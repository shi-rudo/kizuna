import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";
import starlightLinksValidator from "starlight-links-validator";
import { sidebar } from "./src/sidebar.mjs";

// The site is served from a subpath. A link between pages must start with
// /kizuna/, and the links validator fails the build when one does not.
export default defineConfig({
	site: "https://shi-rudo.github.io",
	base: "/kizuna",
	integrations: [
		starlight({
			title: "Kizuna",
			description:
				"A dependency injection container for TypeScript and JavaScript.",
			// The word in the logo is a path, so it needs no font. The symbol alone
			// is public/favicon.svg.
			logo: {
				light: "./src/assets/logo-light.svg",
				dark: "./src/assets/logo-dark.svg",
				replacesTitle: true,
			},
			customCss: ["./src/styles/custom.css"],
			components: { Hero: "./src/components/Hero.astro" },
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
			sidebar,
			routeMiddleware: "./src/route-data.ts",
			plugins: [starlightLinksValidator()],
		}),
	],
});
