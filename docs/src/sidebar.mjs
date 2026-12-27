/** The groups of the sidebar. llms.txt lists the pages in the same order. */
export const sidebar = [
	{ label: "Start", items: ["quick-start"] },
	{
		label: "Guides",
		items: [
			"guides/service-registration",
			"guides/service-lifetimes",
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
		label: "Concepts",
		items: ["concepts/why-dependency-injection", "concepts/anti-patterns"],
	},
	{
		label: "Reference",
		items: [
			"reference/api",
			"reference/errors",
			"reference/diagnostics",
			"reference/compatibility",
			"reference/how-kizuna-is-tested",
		],
	},
];
