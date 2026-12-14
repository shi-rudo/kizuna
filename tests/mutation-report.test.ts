import { describe, expect, it } from "vitest";
import { compareSurvivors } from "../scripts/mutation-report.mjs";

const source = [
	"export function close(state) {",
	"\tif (state.closed) {",
	"\t\treturn;",
	"\t}",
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
	kind: "message",
	reason: "Tests assert on error codes, not on message text.",
};

describe("compareSurvivors", () => {
	it("accepts a report in which every mutant was killed", () => {
		const result = compareSurvivors({
			report: report(conditional("Killed"), message("Timeout")),
			accepted: [],
		});

		expect(result).toEqual({ unexplained: [], stale: [], invalid: [] });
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
				mutator: "ConditionalExpression",
				original: "state.closed",
				replacement: "false",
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

		expect(result).toEqual({ unexplained: [], stale: [], invalid: [] });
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
});
