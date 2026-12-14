/**
 * Compares the surviving mutants of a mutation report with the accepted
 * survivors in tests/mutation/accepted. An entry names a mutant by its file,
 * mutator, original code, replacement, and the source line it starts on, so
 * it stays valid when lines move, and it cannot explain the same mutant at
 * another place.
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

const keyOf = (file, mutator, original, replacement, context) =>
	JSON.stringify([file, mutator, original, replacement, context]);

const isValidEntry = (entry) =>
	survivorKinds.includes(entry.kind) &&
	typeof entry.reason === "string" &&
	entry.reason.trim() !== "" &&
	typeof entry.context === "string" &&
	(entry.count === undefined ||
		(Number.isInteger(entry.count) && entry.count >= 1));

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
 *   accepted: { file: string, survivors: any[] }[] }} input
 */
export const compareSurvivors = ({ report, accepted }) => {
	const invalid = [];
	const budget = new Map();
	for (const { file, survivors } of accepted) {
		for (const entry of survivors) {
			if (!isValidEntry(entry)) {
				invalid.push({ file, ...entry });
				continue;
			}
			const key = keyOf(
				file,
				entry.mutator,
				entry.original,
				entry.replacement,
				entry.context,
			);
			const slot = budget.get(key) ?? { file, entry, left: 0 };
			slot.left += entry.count ?? 1;
			budget.set(key, slot);
		}
	}

	const unexplained = [];
	const crashed = [];
	for (const [file, { source, mutants }] of Object.entries(report.files)) {
		const lines = source.split("\n");
		for (const mutant of mutants) {
			const settled = !unsettled.has(mutant.status);
			if (settled && !crashes.has(mutant.status)) {
				continue;
			}
			const row = {
				file,
				line: mutant.location.start.line,
				mutator: mutant.mutatorName,
				original: originalCode(lines, mutant.location),
				replacement: oneLine(mutant.replacement),
				context: oneLine(lines[mutant.location.start.line - 1]),
				status: mutant.status,
			};
			if (settled) {
				crashed.push(row);
				continue;
			}
			const slot = budget.get(
				keyOf(file, row.mutator, row.original, row.replacement, row.context),
			);
			if (slot && slot.left > 0) {
				slot.left -= 1;
				continue;
			}
			unexplained.push(row);
		}
	}

	const stale = [...budget.values()]
		.filter((slot) => slot.left > 0)
		.map(({ file, entry }) => ({ file, ...entry }));

	return { unexplained, stale, invalid, crashed };
};
