import { spawnSync } from "node:child_process";
import {
	existsSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ContainerBuilder } from "../src";
import vitestConfig from "../vitest.config";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));

/** Installed packages and build output of the documentation site in docs/. */
const generatedDirectories = new Set(["node_modules", "dist", ".astro"]);

function markdownFiles(directory: string): string[] {
	return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
		const path = join(directory, entry.name);

		if (entry.isDirectory()) {
			return generatedDirectories.has(entry.name) ? [] : markdownFiles(path);
		}

		return entry.name.endsWith(".md") ? [path] : [];
	});
}

const publishedMarkdown = [
	join(repositoryRoot, "README.md"),
	join(repositoryRoot, "examples", "README.md"),
	...markdownFiles(join(repositoryRoot, "docs")),
	...markdownFiles(join(repositoryRoot, "skills")),
];

const removedCallsFromAudit = [
	"registerInterface",
	"registerFactory",
	"registerInstance",
	"reset",
] as const;

function codeBlockAfter(markdown: string, heading: string): string {
	const headingIndex = markdown.indexOf(heading);
	if (headingIndex < 0) {
		throw new Error(`Missing documentation heading: ${heading}`);
	}

	const codeBlock = /```typescript\s*\n([\s\S]*?)```/.exec(
		markdown.slice(headingIndex),
	);
	if (!codeBlock?.[1]) {
		throw new Error(`Missing TypeScript block after: ${heading}`);
	}

	return codeBlock[1];
}

/**
 * Returns the `return call()` lines that leave a scope before the call settles:
 * after `await using`, or in a `try` whose `finally` disposes the scope.
 * A heuristic over text: it does not see optional or generic calls, a returned
 * variable, or a sync `dispose()`, and it can report a synchronous call.
 */
function unawaitedScopeReturns(code: string): string[] {
	// The body has no further `try`; the `finally` can hold one level of blocks.
	const disposingTry =
		/\btry\s*\{((?:(?!\btry\b)[\s\S])*?)\}\s*finally\s*\{(?:[^{}]|\{[^{}]*\})*?disposeAsync/g;
	const regions = [...code.matchAll(disposingTry)].map(
		(match) => match[1] ?? "",
	);
	const usingIndex = code.search(/\bawait using\b/);
	if (usingIndex >= 0) {
		regions.push(code.slice(usingIndex));
	}

	return regions.flatMap(
		(region) =>
			region.match(/\breturn (?!await\b|new\b|Response\.)[\w$.]+\(.*/g) ?? [],
	);
}

function normalizedMarkdown(markdown: string): string {
	return markdown.replace(/\s+/g, " ");
}

function strictTypeErrors(source: string, exampleName = "example"): string[] {
	const directory = mkdtempSync(join(repositoryRoot, ".kizuna-doc-example-"));
	const fileName = join(directory, `${exampleName}.ts`);
	writeFileSync(fileName, source);

	try {
		const result = spawnSync(
			process.execPath,
			[
				join(repositoryRoot, "node_modules", "typescript", "bin", "tsc"),
				"--ignoreConfig",
				"--module",
				"esnext",
				"--moduleResolution",
				"bundler",
				"--noEmit",
				"--skipLibCheck",
				"--strict",
				"--target",
				"esnext",
				fileName,
			],
			{ cwd: directory, encoding: "utf8" },
		);
		if (result.status === 0) {
			return [];
		}

		return [`${result.stdout}${result.stderr}`.trim()];
	} finally {
		rmSync(directory, { force: true, recursive: true });
	}
}

function containsCombinedDisposalExample(markdown: string): boolean {
	const codeBlocks = markdown.matchAll(
		/```(?:ts|typescript)\s*\n([\s\S]*?)```/g,
	);

	return [...codeBlocks].some((codeBlock) => {
		const code = codeBlock[1] ?? "";
		return /\.dispose\(\)/.test(code) && /\.disposeAsync\(\)/.test(code);
	});
}

describe("published TypeScript examples", () => {
	it("keeps Quick Start dependency keys aligned with constructor parameters", () => {
		const readme = readFileSync(join(repositoryRoot, "README.md"), "utf8");
		const quickStart = codeBlockAfter(readme, "## 🚀 Quick Start");
		const source = quickStart.replace(
			"from '@shirudo/kizuna'",
			'from "../src"',
		);

		expect(quickStart).toContain("constructor(private logger: Logger)");
		expect(quickStart).toContain(
			"constructor(private db: DatabaseService, private logger: Logger)",
		);
		expect(quickStart).toContain(".registerSingleton('logger', Logger)");
		expect(quickStart).toContain(
			".registerSingleton('db', DatabaseService, ['logger'])",
		);
		expect(quickStart).toContain(
			".registerScoped('userService', UserService, ['db', 'logger'])",
		);
		expect(strictTypeErrors(source, "quick-start")).toEqual([]);
	});

	it("shows the README Quick Start example on the documentation site", () => {
		const readme = readFileSync(join(repositoryRoot, "README.md"), "utf8");
		const page = readFileSync(
			join(repositoryRoot, "docs/src/content/docs/quick-start.md"),
			"utf8",
		);

		expect(codeBlockAfter(page, "## Example")).toBe(
			codeBlockAfter(readme, "## 🚀 Quick Start"),
		);
	});

	// Until version 1.0, the README and the site hold the same chapters.
	it("shows every README example on the documentation site", () => {
		const codeBlocks = (markdown: string) =>
			[
				...markdown.matchAll(
					/```(?:typescript|javascript|json)\s*\n([\s\S]*?)```/g,
				),
			].map((match) => match[1] ?? "");
		const siteExamples = new Set(
			markdownFiles(join(repositoryRoot, "docs/src/content/docs")).flatMap(
				(path) => codeBlocks(readFileSync(path, "utf8")),
			),
		);
		const readmeExamples = codeBlocks(
			readFileSync(join(repositoryRoot, "README.md"), "utf8"),
		);

		expect(readmeExamples.length).toBeGreaterThan(0);
		expect(
			readmeExamples.filter((example) => !siteExamples.has(example)),
		).toEqual([]);
	});

	it.each([
		"typescript",
		"typescript-5.2",
		"typescript-5.9",
		"typescript-6",
	])("compiles the Quick Start example with the documented tsconfig.json and %s", (compiler) => {
		const readme = readFileSync(join(repositoryRoot, "README.md"), "utf8");
		const page = readFileSync(
			join(repositoryRoot, "docs/src/content/docs/quick-start.md"),
			"utf8",
		);
		const options = (markdown: string) =>
			JSON.parse(/```json\s*\n([\s\S]*?)```/.exec(markdown)?.[1] ?? "{}")
				.compilerOptions;
		const directory = mkdtempSync(join(tmpdir(), "kizuna-tsconfig-"));

		try {
			writeFileSync(
				join(directory, "example.ts"),
				codeBlockAfter(page, "## Example"),
			);
			writeFileSync(
				join(directory, "tsconfig.json"),
				JSON.stringify({
					compilerOptions: {
						...options(page),
						noEmit: true,
						types: [],
						paths: {
							"@shirudo/kizuna": [join(repositoryRoot, "dist", "index.d.ts")],
						},
					},
					files: ["example.ts"],
				}),
			);
			const result = spawnSync(
				process.execPath,
				[
					join(repositoryRoot, "node_modules", compiler, "bin", "tsc"),
					"-p",
					directory,
				],
				{ encoding: "utf8" },
			);

			expect(options(readme)).toEqual(options(page));
			expect(options(page).strict).toBe(true);
			expect(result.stdout).toBe("");
			expect(result.status).toBe(0);
		} finally {
			rmSync(directory, { recursive: true, force: true });
		}
	});

	it("keeps the production example of the Quick Start page type-safe", () => {
		const page = readFileSync(
			join(repositoryRoot, "docs/src/content/docs/quick-start.md"),
			"utf8",
		);
		const services = codeBlockAfter(page, "## Example")
			.replace("from '@shirudo/kizuna'", 'from "../src"')
			.split("// Register services")[0];
		const example = codeBlockAfter(page, "## Before production");

		const source = `/// <reference types="node" />\n${services}${example}`;

		expect(strictTypeErrors(source, "production")).toEqual([]);
	});

	it("keeps the example of the start page type-safe", () => {
		const page = readFileSync(
			join(repositoryRoot, "docs/src/content/docs/index.mdx"),
			"utf8",
		);
		const example = codeBlockAfter(page, "## Register, build, run")
			.replace("from '@shirudo/kizuna'", 'from "../src"')
			.replace("// …", "declare place: (item: string) => Promise<void>;");
		const source = `
declare class Database { save(item: string): Promise<void>; }
declare class Mailer { send(text: string): Promise<void>; }
${example}
export {};
`;

		expect(example).toContain("declare place");
		expect(strictTypeErrors(source, "start-page")).toEqual([]);
	});

	it("shows the real messages for the mistakes on the start page", () => {
		const page = readFileSync(
			join(repositoryRoot, "docs/src/content/docs/index.mdx"),
			"utf8",
		);
		const [wrongKey = "", captive = ""] = [
			...page
				.slice(page.indexOf("## Catch mistakes before the first request"))
				.matchAll(/```typescript[^\n]*\n([\s\S]*?)```/g),
		].map((match) => match[1] ?? "");
		// The page shortens a message with "…" and breaks it into lines.
		const shownParts = (example: string) =>
			[...example.matchAll(/^\/\/ (.*)$/gm)]
				.map((match) => match[1])
				.join(" ")
				.split(/…|ContainerValidationError: /)
				.map((part) => part.replace(/^'\. /, "").trim())
				.filter(Boolean);

		const typeErrors = strictTypeErrors(
			`
import { ContainerBuilder } from "../src";
declare class Database { save(item: string): Promise<void>; }
declare class Mailer { send(text: string): Promise<void>; }
declare class Orders { constructor(database: Database, mailer: Mailer); }
${wrongKey}`,
			"start-page-mistake",
		).join("\n");
		expect(shownParts(wrongKey)).toHaveLength(2);
		for (const part of shownParts(wrongKey)) {
			expect(typeErrors).toContain(part);
		}
		expect(typeErrors.match(/error TS/g)).toHaveLength(1);

		class Transaction {}
		class Reports {
			constructor(readonly transaction: Transaction) {}
		}
		const build = () =>
			new ContainerBuilder()
				.registerScoped("transaction", Transaction)
				.registerSingleton("reports", Reports, ["transaction"])
				.build();
		expect(captive.replaceAll("'", '"').replace(/\s+/g, "")).toContain(
			`newContainerBuilder().registerScoped("transaction",Transaction).registerSingleton("reports",Reports,["transaction"]).build();`,
		);
		expect(shownParts(captive)).toHaveLength(1);
		expect(build).toThrow(shownParts(captive)[0]);
	});

	it("keeps the container example of the introduction type-safe", () => {
		const page = readFileSync(
			join(
				repositoryRoot,
				"docs/src/content/docs/concepts/why-dependency-injection.md",
			),
			"utf8",
		);
		const source = `
import { ContainerBuilder } from "../src";

declare const databaseUrl: string;
declare const smtpUrl: string;
interface Mailer {
	send(to: string, text: string): Promise<void>;
}
declare class SmtpMailer implements Mailer {
	constructor(url: string);
	send(to: string, text: string): Promise<void>;
}
declare class DatabasePool {
	constructor(url: string);
	dispose(): Promise<void>;
}
declare class Transaction {
	constructor(pool: DatabasePool);
	commit(): Promise<void>;
}
declare class UserRepository {
	constructor(transaction: Transaction);
	create(email: string): Promise<void>;
}
declare class SignupService {
	constructor(users: UserRepository, mailer: Mailer);
	signUp(email: string): Promise<void>;
}

${codeBlockAfter(page, "## What a container adds")}
export const service: SignupService = container
	.startScope()
	.get("signupService");
`;

		expect(strictTypeErrors(source, "introduction")).toEqual([]);
	});

	it("keeps the shop example of the lifetimes guide type-safe", () => {
		const page = readFileSync(
			join(repositoryRoot, "docs/src/content/docs/guides/service-lifetimes.md"),
			"utf8",
		);
		const source = `
import { ContainerBuilder } from "../src";

declare class Config {
	readonly databaseUrl: string;
	readonly paymentApiKey: string;
}
declare class DatabasePool {
	constructor(url: string);
	dispose(): Promise<void>;
}
declare class PaymentClient {
	constructor(config: Config);
	charge(amount: number): Promise<void>;
}
declare class Notifications {
	add(message: string): void;
}
declare class Transaction {
	constructor(pool: DatabasePool);
	commit(): Promise<void>;
}
declare class OrderRepository {
	constructor(transaction: Transaction);
	save(userId: string): Promise<void>;
}
declare class Stopwatch {
	start(): void;
}
declare class CheckoutService {
	constructor(
		notifications: Notifications,
		orders: OrderRepository,
		payments: PaymentClient,
		stopwatch: Stopwatch,
	);
	placeOrder(): Promise<void>;
}

${codeBlockAfter(page, "## Example: the checkout of an online shop")}
${codeBlockAfter(page, "Two customers send an order at the same time.")}
export const checkout: CheckoutService = container.startScope().get("checkout");
`;

		expect(strictTypeErrors(source, "shop")).toEqual([]);
	});

	it("keeps every example of the anti-patterns page type-safe", () => {
		const page = readFileSync(
			join(repositoryRoot, "docs/src/content/docs/concepts/anti-patterns.md"),
			"utf8",
		);
		const examples = [...page.matchAll(/```typescript\s*\n([\s\S]*?)```/g)].map(
			(match) => match[1] ?? "",
		);
		// A namespace for each example lets two examples use the same names.
		const source = `
import { ContainerBuilder, interfaceToken, type ServiceContainer } from "../src";

declare class TaxTable { readonly taxes: number }
declare class DiscountList { readonly discounts: number }
declare class CurrencyConverter { readonly currencies: number }
declare class OrderRepository { readonly orders: number }
declare class Mailer { readonly mails: number }
declare class PaymentClient {
	charge(amount: number): Promise<void>;
}
type Services = { payments: PaymentClient };

${examples.map((example, index) => `namespace Example${index} {\n${example}}`).join("\n")}
export const used = [ContainerBuilder, interfaceToken];
export type Used = ServiceContainer<Services>;
`;

		// Each of the five anti-patterns has a wrong and a better example.
		expect(examples).toHaveLength(10);
		expect(page.match(/^:::danger\[Wrong\]/gm)).toHaveLength(5);
		expect(page.match(/^:::tip\[Better\]/gm)).toHaveLength(5);
		expect(strictTypeErrors(source, "anti-patterns")).toEqual([]);
	});

	it("states that constructor dependency keys are positional", () => {
		const readme = readFileSync(join(repositoryRoot, "README.md"), "utf8");

		expect(readme).toContain("Dependency keys are positional.");
		expect(readme).toMatch(
			/The first key provides the first constructor\s+parameter\./,
		);
	});

	it("detects combined disposal calls without semicolons", () => {
		const example = [
			"```typescript",
			"container.dispose()",
			"await container.disposeAsync()",
			"```",
		].join("\n");

		expect(containsCombinedDisposalExample(example)).toBe(true);
	});

	it("allows separate synchronous and asynchronous disposal examples", () => {
		const alternatives = [
			"```typescript",
			"container.dispose();",
			"```",
			"```typescript",
			"await container.disposeAsync();",
			"```",
		].join("\n");

		expect(containsCombinedDisposalExample(alternatives)).toBe(false);
	});

	it("presents synchronous and asynchronous disposal as alternatives", () => {
		const readme = readFileSync(join(repositoryRoot, "README.md"), "utf8");
		const disposal = readme.slice(
			readme.indexOf("### 🧹 **Disposal**"),
			readme.indexOf("## 🏗️ Advanced Patterns"),
		);

		expect(disposal).toContain("Choose one disposal API for each container.");
		expect(containsCombinedDisposalExample(disposal)).toBe(false);
	});

	it("lists singleton borrowing in the formal builder API", () => {
		const readme = readFileSync(join(repositoryRoot, "README.md"), "utf8");
		const formalApi = readme.slice(
			readme.indexOf("### ContainerBuilder"),
			readme.indexOf("### RootServiceContainer and ServiceContainer"),
		);

		expect(formalApi).toContain("#### Cross-Container Composition");
		expect(formalApi).toContain(".borrowSingletonFrom<");
	});

	it("do not reintroduce removed calls from the documentation audit", () => {
		const violations: string[] = [];

		for (const path of publishedMarkdown) {
			const markdown = readFileSync(path, "utf8");
			const codeBlocks = markdown.matchAll(
				/```(?:ts|typescript)\s*\n([\s\S]*?)```/g,
			);

			for (const codeBlock of codeBlocks) {
				const code = codeBlock[1] ?? "";

				for (const method of removedCallsFromAudit) {
					if (new RegExp(`\\.${method}\\s*\\(`).test(code)) {
						violations.push(`${relative(repositoryRoot, path)}: .${method}()`);
					}
				}
			}
		}

		expect(violations).toEqual([]);
	});

	it("keeps the examples of the concurrency page type-safe", () => {
		const page = readFileSync(
			join(repositoryRoot, "docs/src/content/docs/guides/concurrency.md"),
			"utf8",
		);
		const examples = [...page.matchAll(/```typescript\s*\n([\s\S]*?)```/g)].map(
			(match) => match[1] ?? "",
		);
		const only = (text: string): string => {
			const found = examples.filter((example) => example.includes(text));
			expect(found, text).toHaveLength(1);
			// The imports stand once at the top of the source.
			return (found[0] ?? "").replace(/^import .*\n/gm, "");
		};
		const stock = examples.filter((example) => example.includes("class Stock"));
		expect(stock).toHaveLength(2);
		const source = `
/// <reference types="node" />
import { parentPort, Worker } from "node:worker_threads";
import { ContainerBuilder } from "../src";

declare class Logger { log(message: string): void }
declare class ReportService {
	constructor(logger: Logger);
	create(month: string): Promise<{ total: number }>;
}
declare class Importer {
	run(file: string): Promise<void>;
}

${only("// container.ts")}
export namespace WorkerFile {
${only("// worker.ts")}
}
export namespace MainFile {
${only("// main.ts").replaceAll("import.meta.url", '"file:///main.js"')}
}
export namespace Jobs {
	declare const files: string[];
	const container = new ContainerBuilder()
		.registerScoped("importer", Importer)
		.build();
	export async function shared(): Promise<void> {
${only("await using scope")}
	}
	export async function separate(): Promise<void> {
${only("container.runInScope((scope) => scope.get('importer')")}
	}
}
${stock.map((example, index) => `export namespace Stock${index} {\nexport ${example}}`).join("\n")}
`;

		expect(strictTypeErrors(source, "concurrency-page")).toEqual([]);
	});

	it("keeps the scope examples of the scopes page type-safe", () => {
		const page = readFileSync(
			join(repositoryRoot, "docs/src/content/docs/guides/scopes.md"),
			"utf8",
		);
		const source = `
import { ContainerBuilder } from "../src";

declare class ReportService {
	create(month: string): Promise<{ total: number }>;
}
const container = new ContainerBuilder()
	.registerScoped("reports", ReportService)
	.build();

export async function run(): Promise<number> {
${codeBlockAfter(page, "## Run work in a scope")}
	return report.total;
}
export async function manual(): Promise<void> {
${codeBlockAfter(page, "## Start and end a scope yourself")}
}
`;

		expect(strictTypeErrors(source, "scopes-page")).toEqual([]);
	});

	it("cannot copy a container or a scope to another thread", () => {
		const container = new ContainerBuilder()
			.registerSingletonFactory("value", () => ({ id: 1 }))
			.build();

		for (const shared of [container, container.startScope()]) {
			expect(() => structuredClone(shared)).toThrow(
				expect.objectContaining({ name: "DataCloneError" }),
			);
		}
	});

	it("keeps the multiple-container README example type-safe", () => {
		const markdown = readFileSync(join(repositoryRoot, "README.md"), "utf8");
		const example = codeBlockAfter(
			markdown,
			"### 🌍 **Multiple Containers for Domain Separation**",
		);
		const source = `
import { ContainerBuilder, interfaceToken } from "../src";

interface IConfig {}
class Logger {}
class EmailService {
    constructor(readonly logger: Logger) {}
}
class DatabaseConfig implements IConfig {}
class UserService {
    constructor(readonly logger: Logger) {}
}
class UserNotificationService {
    constructor(readonly emailService: EmailService) {}
}
class OrderService {
    constructor(readonly logger: Logger) {}
}
class PaymentService {
    constructor(readonly logger: Logger) {}
}

${example}
`;

		expect(strictTypeErrors(source, "multiple-containers")).toEqual([]);
	});

	it("keeps the packaged skill borrowing example type-safe", () => {
		const reference = readFileSync(
			join(
				repositoryRoot,
				"skills",
				"kizuna",
				"references",
				"registration-patterns.md",
			),
			"utf8",
		);
		const referenceExample = codeBlockAfter(
			reference,
			"## Borrowed singleton",
		).replace("from '@shirudo/kizuna'", 'from "../src"');
		const declarations = `
class Logger {
    log(_message: string): void {}
}
class MetricsCollector {
    increment(_name: string): void {}
}
class UserService {
    constructor(..._dependencies: unknown[]) {}
}
`;

		expect(
			strictTypeErrors(
				`${declarations}\n${referenceExample}`,
				"skill-borrowed-singleton",
			),
		).toEqual([]);
	});

	it("keeps the packaged skill core workflow example type-safe", () => {
		const skill = readFileSync(
			join(repositoryRoot, "skills", "kizuna", "SKILL.md"),
			"utf8",
		);
		const example = codeBlockAfter(skill, "## Core workflow").replace(
			"from '@shirudo/kizuna'",
			'from "../src"',
		);

		expect(strictTypeErrors(example, "skill-core-workflow")).toEqual([]);
	});

	it("awaits the work before a scope is disposed", () => {
		const violations: string[] = [];

		for (const path of publishedMarkdown) {
			for (const match of readFileSync(path, "utf8").matchAll(
				/```(?:ts|typescript)\s*\n([\s\S]*?)```/g,
			)) {
				for (const line of unawaitedScopeReturns(match[1] ?? "")) {
					violations.push(`${relative(repositoryRoot, path)}: ${line}`);
				}
			}
		}

		expect(violations).toEqual([]);
	});

	it("does not pass factories to constructor registration methods", () => {
		const violations: string[] = [];
		const factoryPassedToConstructorRegistration =
			/\.register(?:Singleton|Scoped|Transient)\s*\(\s*[^,]+,\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/g;

		for (const path of publishedMarkdown) {
			const markdown = readFileSync(path, "utf8");
			for (const match of markdown.matchAll(
				/```(?:ts|typescript)\s*\n([\s\S]*?)```/g,
			)) {
				const code = match[1] ?? "";
				if (factoryPassedToConstructorRegistration.test(code)) {
					violations.push(relative(repositoryRoot, path));
				}
				factoryPassedToConstructorRegistration.lastIndex = 0;
			}
		}

		expect(violations).toEqual([]);
	});

	it("does not claim that containers enforce domain boundaries", () => {
		const example = readFileSync(
			join(
				repositoryRoot,
				"examples",
				"multiple-containers-domain-separation.ts",
			),
			"utf8",
		);

		expect(example).not.toMatch(
			/Prevents cross-domain dependencies|Clear domain boundaries/,
		);
	});
});

describe("accepted ADR contracts", () => {
	it("keeps the unified API decision executable", () => {
		const adr = readFileSync(
			join(repositoryRoot, "docs", "adr", "003-unified-container-api.md"),
			"utf8",
		);
		const example = codeBlockAfter(adr, "## Decision");
		const source = `
import { ContainerBuilder, interfaceToken } from "../src";

interface IDatabase {}
interface ICache {}
class Logger {}
class ConsoleLogger extends Logger {}
class PostgreSQLDatabase implements IDatabase {
    constructor(readonly logger: Logger) {}
}
class RedisCache implements ICache {
    constructor(readonly logger: Logger) {}
}
class UserService {
    constructor(
        readonly database: IDatabase,
        readonly logger: Logger,
    ) {}
}
declare function createConfiguration(logger: Logger): { logger: Logger };

${example}
`;

		expect(strictTypeErrors(source, "adr-003-unified-api")).toEqual([]);
		expect(adr).toContain("ADR-001");
		expect(adr).toContain("ADR-008");
		expect(adr).toContain("ADR-009");
		expect(adr).toContain(
			"Both `validate()` and eager `build()` report the same graph errors.",
		);
	});

	it("documents a shutdown that lets running requests finish first", () => {
		const readme = normalizedMarkdown(
			readFileSync(join(repositoryRoot, "README.md"), "utf8"),
		);
		const middleware = readFileSync(
			join(
				repositoryRoot,
				"skills",
				"kizuna",
				"references",
				"scoping-and-middleware.md",
			),
			"utf8",
		);

		expect(readme).toContain(
			"Dispose the root container only after the running requests finish.",
		);
		expect(middleware).toContain("server.close(");
		expect(middleware).toContain("onApplicationShutdown");
		expect(middleware).not.toContain("kizunaContainer.dispose();");
	});

	it("documents that a failed resolution does not clean up transient values", () => {
		const readme = normalizedMarkdown(
			readFileSync(join(repositoryRoot, "README.md"), "utf8"),
		);
		const lifecycleGuide = normalizedMarkdown(
			readFileSync(
				join(
					repositoryRoot,
					"skills",
					"kizuna",
					"references",
					"lifecycle-guide.md",
				),
				"utf8",
			),
		);

		expect(readme).toContain(
			"If a resolution fails, Kizuna does not clean up the transient values that it already created for it.",
		);
		expect(readme).toContain(
			"If one entry fails, `getAll()` throws and returns no services.",
		);
		expect(lifecycleGuide).toContain(
			"A failed resolution does not clean up the transient values that it already created",
		);
	});

	it("names no removed alias in the README", () => {
		const readme = readFileSync(join(repositoryRoot, "README.md"), "utf8");

		for (const removed of [
			"ServiceProviderToken",
			"TypeSafeServiceLocator",
			".count: number",
		]) {
			expect(readme).not.toContain(removed);
		}
	});

	it("records why Kizuna does not detect a disposal that waits for itself", () => {
		const readme = normalizedMarkdown(
			readFileSync(join(repositoryRoot, "README.md"), "utf8"),
		);
		const adrPath = join(
			repositoryRoot,
			"docs",
			"adr",
			"014-self-waiting-disposal.md",
		);

		expect(existsSync(adrPath)).toBe(true);
		const adr = normalizedMarkdown(readFileSync(adrPath, "utf8"));
		expect(adr).toContain("Kizuna keeps both patterns as usage rules.");
		expect(readme).toContain("#### When `disposeAsync()` never settles");
		expect(readme).toContain(
			"[ADR-014](./docs/adr/014-self-waiting-disposal.md)",
		);
	});

	it("explains why DISPOSABLE_TRANSIENT does not inspect a transient Promise", () => {
		const readme = normalizedMarkdown(
			readFileSync(join(repositoryRoot, "README.md"), "utf8"),
		);
		const diagnosticsGuide = normalizedMarkdown(
			readFileSync(
				join(
					repositoryRoot,
					"skills",
					"kizuna",
					"references",
					"diagnostics.md",
				),
				"utf8",
			),
		);
		const adr = normalizedMarkdown(
			readFileSync(
				join(repositoryRoot, "docs", "adr", "013-diagnostic-events.md"),
				"utf8",
			),
		);

		for (const document of [readme, diagnosticsGuide, adr]) {
			expect(document).toMatch(
				/(?:would hide|hides) a rejection that the caller ignores/,
			);
		}
		expect(readme).toContain(
			"Register an `async` resource that needs cleanup as scoped or singleton.",
		);
		expect(diagnosticsGuide).toContain(
			"registerScopedFactory('connection', async () => pool.connect())",
		);
	});

	it("documents the current scope replication contract", () => {
		const adr = normalizedMarkdown(
			readFileSync(
				join(repositoryRoot, "docs", "adr", "006-scope-creation-strategy.md"),
				"utf8",
			),
		);

		expect(adr).toContain(
			"It does not look up scoped or transient services in its parent, and it creates its own wrapper for each such registration that it resolves.",
		);
		expect(adr).toContain(
			"A scope uses the wrapper of the root for them and resolves it through the singleton resolver of the root (ADR-015).",
		);
		expect(adr).toContain(
			"A scope creates the wrapper of a registration when it resolves the key for the first time, and keeps it for later lookups.",
		);
		expect(adr).toContain(
			"A scope that outlives its root cannot create services anymore.",
		);
		expect(adr).not.toContain(
			"Each scope gets a new wrapper for each registration.",
		);
		expect(adr).toContain(
			"Scoped and transient lifecycles create new lifecycle instances.",
		);
		expect(adr).toContain(
			"Singleton and borrowed singleton lifecycles stay shared.",
		);
	});

	it("documents unregistered self-resolution as a compile-time error", () => {
		const adr = normalizedMarkdown(
			readFileSync(
				join(repositoryRoot, "docs", "adr", "008-self-registration-pattern.md"),
				"utf8",
			),
		);

		expect(adr).toContain(
			"TypeScript rejects an unregistered container dependency during registration.",
		);
		expect(adr).not.toContain("would lead to a resolution error");
	});

	it("states concurrency limits without unsupported adoption claims", () => {
		const adr = normalizedMarkdown(
			readFileSync(
				join(
					repositoryRoot,
					"docs",
					"adr",
					"010-concurrency-responsibility.md",
				),
				"utf8",
			),
		);

		expect(adr).toContain(
			"Kizuna does not serialize concurrent application work.",
		);
		expect(adr).toContain(
			"Create one root container in each worker or isolate.",
		);
		expect(adr).not.toContain("99%");
		expect(adr).not.toContain("ASP.NET Core");
		expect(adr).not.toContain("Spring Framework");
	});
});

describe("published feature evidence", () => {
	it("documents the coverage thresholds that CI enforces", () => {
		const evidence = readFileSync(
			join(repositoryRoot, "docs", "feature-evidence.md"),
			"utf8",
		);
		const ci = readFileSync(
			join(repositoryRoot, ".github", "workflows", "ci.yml"),
			"utf8",
		);
		const thresholds = (vitestConfig.test?.coverage?.thresholds ??
			{}) as Record<string, unknown>;
		const metrics = ["statements", "branches", "functions", "lines"];
		const row = (label: string, values: Record<string, unknown>): string => {
			const parts = metrics.flatMap((metric) => {
				const value = values[100] === true ? 100 : values[metric];
				return typeof value === "number" ? [`${value} % ${metric}`] : [];
			});
			return `- ${label}: ${parts.join(", ")}`;
		};
		const globs = Object.entries(thresholds).filter(
			(entry): entry is [string, Record<string, unknown>] =>
				typeof entry[1] === "object" && entry[1] !== null,
		);

		expect(globs.length).toBeGreaterThan(0);
		expect(ci).toContain("run: pnpm coverage");
		expect(evidence).toContain("`pnpm coverage`");
		expect(evidence).toContain(row("All runtime code", thresholds));
		for (const [glob, values] of globs) {
			expect(evidence).toContain(row(`\`${glob}\``, values));
		}
	});

	it("documents every stable public export", () => {
		const documents = [
			readFileSync(join(repositoryRoot, "README.md"), "utf8"),
			readFileSync(
				join(repositoryRoot, "docs", "migrations", "public-api-hardening.md"),
				"utf8",
			),
		];
		const runtimeExports = [
			"ContainerBuilder",
			"interfaceToken",
			"ServiceContainerToken",
			"CircularDependencyError",
			"ContainerValidationError",
			"DisposalError",
			"ServiceNotRegisteredError",
			"RegistrationKindError",
			"ServiceResolutionError",
			"ContainerDisposedError",
			"DisposalInProgressError",
			"RegistrationConflictError",
			"BuilderAlreadyBuiltError",
			"InvalidServiceKeyError",
			"InvalidBuildOptionsError",
			"InvalidRegistrationError",
			"InvalidModuleError",
			"SingletonBorrowError",
			"ScopeRequiredError",
		];
		const typeExports = [
			"RootServiceContainer",
			"ServiceContainer",
			"MultiRegistration",
			"RegistrationKind",
			"SingletonBorrowFailureReason",
			"InterfaceToken",
			"DisposalFailure",
			"DisposalOperation",
			"ContainerBuildOptions",
			"DiagnosticsOptions",
			"DisposeAsyncOptions",
			"DisposalSignal",
			"DiagnosticListener",
			"DiagnosticListenerErrorHandler",
			"DiagnosticLevel",
			"DiagnosticEvent",
			"DiagnosticContainerKind",
			"UnawaitedCleanupFailedEvent",
			"ContainerBuiltEvent",
			"ScopeStartedEvent",
			"ContainerDisposedEvent",
			"ServiceCreatedEvent",
			"DisposableTransientEvent",
			"UndeclaredDependencyEvent",
			"ValidationIssue",
			"ValidationIssueCode",
			"ValidationPathSegment",
		];

		for (const document of documents) {
			for (const publicExport of [...runtimeExports, ...typeExports]) {
				expect(document).toContain(`- \`${publicExport}\``);
			}
			expect(document).not.toContain("exports four runtime values");
		}
	});

	it("keeps type-safe mock examples free of unsafe type escapes", () => {
		const readme = readFileSync(join(repositoryRoot, "README.md"), "utf8");
		const heading = "### 🧪 **Testing with Type-Safe Mocks**";
		const sectionStart = readme.indexOf(heading);
		const sectionEnd = readme.indexOf("\n### ", sectionStart + heading.length);
		const section = readme.slice(sectionStart, sectionEnd);
		const example = codeBlockAfter(readme, heading).replace(
			"from '@shirudo/kizuna'",
			'from "../src"',
		);
		const domainExample = readFileSync(
			join(
				repositoryRoot,
				"examples",
				"multiple-containers-domain-separation.ts",
			),
			"utf8",
		);
		const domainTestingStart = domainExample.indexOf(
			"Example: Testing with type-safe mocks",
		);
		const domainTestingEnd = domainExample.indexOf(
			"// MAIN EXECUTION",
			domainTestingStart,
		);
		const testingGuide = readFileSync(
			join(repositoryRoot, "skills", "kizuna", "references", "testing.md"),
			"utf8",
		);

		expect(section).not.toMatch(/\bany\b/);
		expect(
			domainExample.slice(domainTestingStart, domainTestingEnd),
		).not.toMatch(/\bany\b/);
		expect(testingGuide).not.toMatch(/\bany\b/);
		expect(strictTypeErrors(example, "type-safe-mocks")).toEqual([]);
	});

	it("maps each retained feature claim to evidence and an exact limit", () => {
		const evidencePath = join(repositoryRoot, "docs", "feature-evidence.md");

		expect(existsSync(evidencePath)).toBe(true);
		if (!existsSync(evidencePath)) {
			return;
		}

		const evidence = readFileSync(evidencePath, "utf8");
		const rows = evidence
			.split("\n")
			.filter((line) => /^\| .+ \|$/.test(line))
			.slice(2);

		expect(rows.length).toBeGreaterThanOrEqual(12);
		for (const row of rows) {
			const cells = row
				.split("|")
				.slice(1, -1)
				.map((cell) => cell.trim());
			expect(cells).toHaveLength(3);
			expect(cells[1]).toMatch(/\[[^\]]+\]\([^)]+\)/);
			expect(cells[2]?.length).toBeGreaterThan(0);
		}

		for (const match of evidence.matchAll(
			/\[[^\]]+\]\(([^)#]+)(?:#[^)]+)?\)/g,
		)) {
			const target = match[1];
			if (target && !/^[a-z]+:/i.test(target)) {
				expect(existsSync(join(repositoryRoot, "docs", target))).toBe(true);
			}
		}

		const packageJson = JSON.parse(
			readFileSync(join(repositoryRoot, "package.json"), "utf8"),
		) as { dependencies?: Record<string, string> };
		expect(packageJson.dependencies ?? {}).toEqual({});
	});

	it("states the domain-container enforcement boundary", () => {
		const readme = normalizedMarkdown(
			readFileSync(join(repositoryRoot, "README.md"), "utf8"),
		);
		const exampleReadme = normalizedMarkdown(
			readFileSync(join(repositoryRoot, "examples", "README.md"), "utf8"),
		);
		const exampleSource = normalizedMarkdown(
			readFileSync(
				join(
					repositoryRoot,
					"examples",
					"multiple-containers-domain-separation.ts",
				),
				"utf8",
			),
		);
		const skill = normalizedMarkdown(
			readFileSync(
				join(repositoryRoot, "skills", "kizuna", "SKILL.md"),
				"utf8",
			),
		);

		expect(readme).toContain("Kizuna does not enforce domain boundaries.");
		expect(exampleReadme).toContain(
			"Kizuna does not enforce domain boundaries.",
		);
		expect(exampleSource).toContain(
			"Kizuna does not enforce domain boundaries.",
		);
		expect(skill).toContain("Kizuna does not enforce domain boundaries.");
	});

	it("limits release-candidate claims to completed quality gates", () => {
		const readme = readFileSync(join(repositoryRoot, "README.md"), "utf8");
		const evidence = existsSync(
			join(repositoryRoot, "docs", "feature-evidence.md"),
		)
			? readFileSync(
					join(repositoryRoot, "docs", "feature-evidence.md"),
					"utf8",
				)
			: "";
		const ci = readFileSync(
			join(repositoryRoot, ".github", "workflows", "ci.yml"),
			"utf8",
		);
		const e2e = readFileSync(
			join(repositoryRoot, ".github", "workflows", "e2e.yml"),
			"utf8",
		);
		const packedValidation = readFileSync(
			join(repositoryRoot, "tests", "fixtures", "package-validation.mjs"),
			"utf8",
		);

		expect(readme).not.toContain("production use is encouraged");
		expect(readme).not.toContain("The API surface is finalized");
		expect(readme).toContain("[Feature claims and evidence]");
		for (const version of ["22.12.x", "24.x", "26.x"]) {
			expect(ci).toContain(version);
			expect(evidence).toContain(`\`${version}\``);
		}
		for (const command of [
			"pnpm build",
			"pnpm test",
			"pnpm test:types",
			"pnpm test:examples",
		]) {
			expect(ci).toContain(command);
			expect(evidence).toContain(`\`${command}\``);
		}
		expect(e2e).toContain("pnpm pack --json");
		expect(e2e).toContain("pnpm run build");
		expect(e2e).toContain("'ContainerValidationError'");
		expect(e2e).toContain("node package-validation.mjs");
		expect(e2e).toContain("vite build --config vite.tree-shaking.config.mjs");
		expect(e2e).toContain("node check-tree-shaking.mjs");
		expect(packedValidation).toContain(
			"error instanceof ContainerValidationError",
		);
		expect(packedValidation).toContain('"CIRCULAR_DEPENDENCY"');
		expect(packedValidation).toContain(
			"error instanceof CircularDependencyError",
		);
		expect(evidence).toContain(
			"These quality gates do not certify an application for production use.",
		);
	});
});
