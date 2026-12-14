import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	compareSurvivors,
	readAcceptedSurvivors,
} from "../scripts/mutation-report.mjs";

const source = [
	"export function close(state) {",
	"\tif (state.closed) {",
	"\t\treturn;",
	"\t}",
	'\tthrow new Error("not open");',
	"}",
	'export const fail = () => new Error("not open");',
	"export function open(state) {",
	'\tthrow new Error("not open");',
	"}",
	"export function open(state) {",
	'\tthrow new Error("not open");',
	"}",
].join("\n");

const mutant = (
	status: string,
	mutatorName: string,
	replacement: string,
	start: { line: number; column: number },
	end: { line: number; column: number },
) => ({ status, mutatorName, replacement, location: { start, end } });

const conditional = (status: string) =>
	mutant(
		status,
		"ConditionalExpression",
		"false",
		{ line: 2, column: 6 },
		{ line: 2, column: 18 },
	);

const message = (status: string) =>
	mutant(
		status,
		"StringLiteral",
		'""',
		{ line: 5, column: 18 },
		{ line: 5, column: 28 },
	);

const sameMessageElsewhere = (status: string) =>
	mutant(
		status,
		"StringLiteral",
		'""',
		{ line: 7, column: 37 },
		{ line: 7, column: 47 },
	);

const messageInOpen = (status: string, line: number) =>
	mutant(
		status,
		"StringLiteral",
		'""',
		{ line, column: 18 },
		{ line, column: 28 },
	);

const block = (status: string) =>
	mutant(
		status,
		"BlockStatement",
		"{}",
		{ line: 2, column: 20 },
		{ line: 4, column: 3 },
	);

const report = (...mutants: unknown[]) => ({
	files: { "src/state.ts": { source, mutants } },
});

const accepted = (...survivors: unknown[]) => [
	{ file: "src/state.ts", survivors },
];

const messageEntry = {
	mutator: "StringLiteral",
	original: '"not open"',
	replacement: '""',
	context: ["}", 'throw new Error("not open");', "}"],
	kind: "message",
	reason: "Tests assert on error codes, not on message text.",
};

describe("compareSurvivors", () => {
	it("accepts a report in which every mutant was killed", () => {
		const result = compareSurvivors({
			report: report(conditional("Killed"), message("Timeout")),
			accepted: [],
		});

		expect(result).toEqual({
			unexplained: [],
			stale: [],
			invalid: [],
			crashed: [],
			ambiguous: [],
		});
	});

	it("reports a surviving mutant that no entry explains", () => {
		const result = compareSurvivors({
			report: report(conditional("Survived")),
			accepted: [],
		});

		expect(result.unexplained).toEqual([
			{
				file: "src/state.ts",
				line: 2,
				occurrence: 1,
				mutator: "ConditionalExpression",
				original: "state.closed",
				replacement: "false",
				context: [
					"export function close(state) {",
					"if (state.closed) {",
					"return;",
				],
				status: "Survived",
			},
		]);
	});

	it("reports a mutant that no test covers as unexplained", () => {
		const result = compareSurvivors({
			report: report(conditional("NoCoverage")),
			accepted: [],
		});

		expect(result.unexplained).toHaveLength(1);
		expect(result.unexplained[0]?.status).toBe("NoCoverage");
	});

	it("matches an entry by mutator, original code, and replacement", () => {
		const result = compareSurvivors({
			report: report(message("Survived")),
			accepted: accepted(messageEntry),
		});

		expect(result).toEqual({
			unexplained: [],
			stale: [],
			invalid: [],
			crashed: [],
			ambiguous: [],
		});
	});

	it("does not let an entry explain a different replacement", () => {
		const result = compareSurvivors({
			report: report(message("Survived")),
			accepted: accepted({ ...messageEntry, replacement: '"other"' }),
		});

		expect(result.unexplained).toHaveLength(1);
		expect(result.stale).toHaveLength(1);
	});

	it("joins the lines of a multi-line mutant into one line", () => {
		const result = compareSurvivors({
			report: report(block("Survived")),
			accepted: [],
		});

		expect(result.unexplained[0]?.original).toBe("{ return; }");
	});

	it("reports an entry whose mutant was killed as stale", () => {
		const result = compareSurvivors({
			report: report(message("Killed")),
			accepted: accepted(messageEntry),
		});

		expect(result.stale).toEqual([{ file: "src/state.ts", ...messageEntry }]);
	});

	it("explains as many survivors as the count of an entry", () => {
		const result = compareSurvivors({
			report: report(message("Survived"), message("Survived")),
			accepted: accepted({ ...messageEntry, count: 1 }),
		});

		expect(result.unexplained).toHaveLength(1);
	});

	it("rejects an entry without a known kind or a reason", () => {
		const result = compareSurvivors({
			report: report(),
			accepted: accepted(
				{ ...messageEntry, kind: "later" },
				{ ...messageEntry, reason: " " },
			),
		});

		expect(result.invalid).toHaveLength(2);
	});

	it("does not let an entry explain the same mutant on another line", () => {
		const result = compareSurvivors({
			report: report(message("Killed"), sameMessageElsewhere("Survived")),
			accepted: accepted(messageEntry),
		});

		expect(result.unexplained).toHaveLength(1);
		expect(result.stale).toHaveLength(1);
	});

	it("needs an entry for a mutant that the source tells the run to skip", () => {
		const result = compareSurvivors({
			report: report(message("Ignored")),
			accepted: [],
		});

		expect(result.unexplained[0]?.status).toBe("Ignored");
	});

	it("lists mutants that crashed the test run", () => {
		const result = compareSurvivors({
			report: report(conditional("RuntimeError"), message("CompileError")),
			accepted: [],
		});

		expect(result.crashed.map((row) => row.status)).toEqual([
			"RuntimeError",
			"CompileError",
		]);
		expect(result.unexplained).toEqual([]);
	});

	it.each([0, -1, 1.5, "2"])("rejects the count %j", (count) => {
		const result = compareSurvivors({
			report: report(message("Survived")),
			accepted: accepted({ ...messageEntry, count }),
		});

		expect(result.invalid).toHaveLength(1);
	});

	it("does not let an entry explain the same line between other lines", () => {
		const result = compareSurvivors({
			report: report(message("Killed"), messageInOpen("Survived", 9)),
			accepted: accepted(messageEntry),
		});

		expect(result.unexplained).toHaveLength(1);
		expect(result.stale).toHaveLength(1);
	});

	it("warns when an entry fits more mutants than its count", () => {
		const entry = {
			...messageEntry,
			context: [
				"export function open(state) {",
				'throw new Error("not open");',
				"}",
			],
		};

		const result = compareSurvivors({
			report: report(messageInOpen("Survived", 9), messageInOpen("Killed", 12)),
			accepted: accepted(entry),
		});

		expect(result.unexplained).toEqual([]);
		expect(result.ambiguous).toEqual([
			{ file: "src/state.ts", ...entry, matches: 2 },
		]);
	});

	it("tells identical mutants apart by the occurrence of an entry", () => {
		const entry = {
			...messageEntry,
			context: [
				"export function open(state) {",
				'throw new Error("not open");',
				"}",
			],
			occurrence: 2,
		};

		const result = compareSurvivors({
			report: report(messageInOpen("Killed", 9), messageInOpen("Survived", 12)),
			accepted: accepted(entry),
		});

		expect(result).toMatchObject({ unexplained: [], stale: [], ambiguous: [] });
	});

	it("does not let an entry with an occurrence explain another one", () => {
		const result = compareSurvivors({
			report: report(message("Survived")),
			accepted: accepted({ ...messageEntry, occurrence: 2 }),
		});

		expect(result.unexplained).toHaveLength(1);
		expect(result.stale).toHaveLength(1);
	});

	it.each([0, 1.5, "2"])("rejects the occurrence %j", (occurrence) => {
		const result = compareSurvivors({
			report: report(message("Survived")),
			accepted: accepted({ ...messageEntry, occurrence }),
		});

		expect(result.invalid).toHaveLength(1);
	});

	it("numbers identical mutants in source order, not in report order", () => {
		const entry = {
			...messageEntry,
			context: [
				"export function open(state) {",
				'throw new Error("not open");',
				"}",
			],
			occurrence: 2,
		};

		const result = compareSurvivors({
			report: report(messageInOpen("Survived", 12), messageInOpen("Killed", 9)),
			accepted: accepted(entry),
		});

		expect(result).toMatchObject({ unexplained: [], stale: [] });
	});

	it("reports entries of a file that the report does not contain as stale", () => {
		const result = compareSurvivors({
			report: report(),
			accepted: [{ file: "src/other.ts", survivors: [messageEntry] }],
		});

		expect(result.stale).toHaveLength(1);
	});

	it("skips entries of a file that a partial report does not contain", () => {
		const result = compareSurvivors({
			report: report(),
			accepted: [{ file: "src/other.ts", survivors: [messageEntry] }],
			onlyReportedFiles: true,
		});

		expect(result.stale).toEqual([]);
	});

	it("still reports an invalid entry of a file that a partial report skips", () => {
		const result = compareSurvivors({
			report: report(),
			accepted: [
				{ file: "src/other.ts", survivors: [{ ...messageEntry, reason: "" }] },
			],
			onlyReportedFiles: true,
		});

		expect(result.invalid).toHaveLength(1);
	});
});

describe("readAcceptedSurvivors", () => {
	it("reads every JSON file of the folder", () => {
		const dir = mkdtempSync(join(tmpdir(), "accepted-"));
		writeFileSync(
			join(dir, "a.json"),
			JSON.stringify({ file: "src/a.ts", survivors: [] }),
		);
		writeFileSync(join(dir, ".gitkeep"), "");

		const result = readAcceptedSurvivors(dir);

		rmSync(dir, { recursive: true, force: true });
		expect(result).toEqual([{ file: "src/a.ts", survivors: [] }]);
	});

	it("treats a missing folder as no entries", () => {
		const result = readAcceptedSurvivors(
			join(tmpdir(), "no-such-accepted-dir"),
		);

		expect(result).toEqual([]);
	});
});
