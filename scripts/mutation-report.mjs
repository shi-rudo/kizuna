/**
 * Compares the surviving mutants of a mutation report with the accepted
 * survivors in tests/mutation/accepted. An entry names a mutant by its file,
 * mutator, original code, replacement, and context: the source line it starts
 * on with the nearest non-blank line before and after it. So an entry stays
 * valid when lines move, and it rarely fits a second mutant. When it does,
 * the comparison reports the entry as ambiguous.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Why a mutant may survive. */
export const survivorKinds = Object.freeze([
	// The mutant cannot change any observable behavior.
	"equivalent",
	// The mutant changes only the text of an error or a diagnostic message.
	// Callers branch on codes, and tests do not pin message text.
	"message",
	// The mutant changes only how fast a result comes, not the result.
	"performance",
]);

// An ignored mutant was skipped by a comment in the source. It needs an
// entry like a survivor, so every skip has a kind and a reason.
const unsettled = new Set(["Survived", "NoCoverage", "Ignored"]);
// The test run crashed on these mutants, so no assertion decided them.
const crashes = new Set(["RuntimeError", "CompileError"]);

const oneLine = (code) => code.replace(/\s+/g, " ").trim();

const originalCode = (lines, { start, end }) => {
	const spanned = lines.slice(start.line - 1, end.line);
	spanned[spanned.length - 1] = spanned[spanned.length - 1].slice(
		0,
		end.column - 1,
	);
	spanned[0] = spanned[0].slice(start.column - 1);
	return oneLine(spanned.join(" "));
};

const nonBlank = (lines, index, step) => {
	for (let i = index + step; i >= 0 && i < lines.length; i += step) {
		const line = oneLine(lines[i]);
		if (line !== "") {
			return line;
		}
	}
	return "";
};

const contextOf = (lines, line) => [
	nonBlank(lines, line - 1, -1),
	oneLine(lines[line - 1]),
	nonBlank(lines, line - 1, 1),
];

// An entry without an occurrence fits every mutant with the same key. The
// occurrence, the position among those mutants in file order starting at 1,
// tells identical mutants apart, also two on the same line.
const keyOf = (
	file,
	mutator,
	original,
	replacement,
	context,
	occurrence = null,
) =>
	JSON.stringify([file, mutator, original, replacement, context, occurrence]);

const bySourcePosition = ({ location: a }, { location: b }) =>
	a.start.line - b.start.line ||
	a.start.column - b.start.column ||
	a.end.line - b.end.line ||
	a.end.column - b.end.column;

const isPositiveInteger = (value) => Number.isInteger(value) && value >= 1;

const isValidEntry = (entry) =>
	survivorKinds.includes(entry.kind) &&
	typeof entry.reason === "string" &&
	entry.reason.trim() !== "" &&
	Array.isArray(entry.context) &&
	entry.context.length === 3 &&
	entry.context.every((line) => typeof line === "string") &&
	(entry.count === undefined || isPositiveInteger(entry.count)) &&
	(entry.occurrence === undefined || isPositiveInteger(entry.occurrence));

/** Reads every JSON file of the folder. A missing folder has no entries. */
export const readAcceptedSurvivors = (dir) =>
	existsSync(dir)
		? readdirSync(dir)
				.filter((name) => name.endsWith(".json"))
				.sort()
				.map((name) => JSON.parse(readFileSync(join(dir, name), "utf8")))
		: [];

/**
 * @param {{ report: { files: Record<string, { source: string, mutants: any[] }> },
 *   accepted: { file: string, survivors: any[] }[],
 *   onlyReportedFiles?: boolean }} input
 */
export const compareSurvivors = ({
	report,
	accepted,
	onlyReportedFiles = false,
}) => {
	const invalid = [];
	const budget = new Map();
	for (const { file, survivors } of accepted) {
		// A run over some files cannot judge the entries of the others. A full
		// run keeps them, so the entries of a removed file show as stale.
		const skipped = onlyReportedFiles && !Object.hasOwn(report.files, file);
		for (const entry of survivors) {
			if (!isValidEntry(entry)) {
				invalid.push({ file, ...entry });
				continue;
			}
			if (skipped) {
				continue;
			}
			const key = keyOf(
				file,
				entry.mutator,
				entry.original,
				entry.replacement,
				entry.context,
				entry.occurrence,
			);
			const slot = budget.get(key) ?? { file, entry, left: 0, total: 0 };
			slot.left += entry.count ?? 1;
			slot.total += entry.count ?? 1;
			budget.set(key, slot);
		}
	}

	const unexplained = [];
	const crashed = [];
	const matches = new Map();
	for (const [file, { source, mutants }] of Object.entries(report.files)) {
		const lines = source.split("\n");
		// The report lists mutants in the order their runs finished. Numbering
		// occurrences needs a stable order: the position in the source.
		for (const mutant of [...mutants].sort(bySourcePosition)) {
			const original = originalCode(lines, mutant.location);
			const replacement = oneLine(mutant.replacement);
			const context = contextOf(lines, mutant.location.start.line);
			const key = keyOf(
				file,
				mutant.mutatorName,
				original,
				replacement,
				context,
			);
			const occurrence = (matches.get(key) ?? 0) + 1;
			matches.set(key, occurrence);
			const occurrenceKey = keyOf(
				file,
				mutant.mutatorName,
				original,
				replacement,
				context,
				occurrence,
			);
			matches.set(occurrenceKey, 1);
			const settled = !unsettled.has(mutant.status);
			if (settled && !crashes.has(mutant.status)) {
				continue;
			}
			const row = {
				file,
				line: mutant.location.start.line,
				occurrence,
				mutator: mutant.mutatorName,
				original,
				replacement,
				context,
				status: mutant.status,
			};
			if (settled) {
				crashed.push(row);
				continue;
			}
			const slot = [budget.get(occurrenceKey), budget.get(key)].find(
				(candidate) => candidate && candidate.left > 0,
			);
			if (slot) {
				slot.left -= 1;
				continue;
			}
			unexplained.push(row);
		}
	}

	const stale = [...budget.values()]
		.filter((slot) => slot.left > 0)
		.map(({ file, entry }) => ({ file, ...entry }));

	// An entry that fits more mutants than its count could later explain a
	// mutant at another place without a stale or unexplained row.
	const ambiguous = [];
	for (const [key, { file, entry, total }] of budget) {
		const count = matches.get(key) ?? 0;
		if (count > total) {
			ambiguous.push({ file, ...entry, matches: count });
		}
	}

	return { unexplained, stale, invalid, crashed, ambiguous };
};
