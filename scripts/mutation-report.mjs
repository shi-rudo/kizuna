/**
 * Compares the surviving mutants of a mutation report with the accepted
 * survivors in tests/mutation/accepted. An entry names a mutant by its file,
 * mutator, original code, and replacement, so it stays valid when lines move.
 */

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

const unsettled = new Set(["Survived", "NoCoverage"]);

const originalCode = (source, { start, end }) => {
	const lines = source.split("\n").slice(start.line - 1, end.line);
	lines[lines.length - 1] = lines[lines.length - 1].slice(0, end.column - 1);
	lines[0] = lines[0].slice(start.column - 1);
	return oneLine(lines.join(" "));
};

const oneLine = (code) => code.replace(/\s+/g, " ").trim();

const keyOf = (file, mutator, original, replacement) =>
	JSON.stringify([file, mutator, original, replacement]);

/**
 * @param {{ report: { files: Record<string, { source: string, mutants: any[] }> },
 *   accepted: { file: string, survivors: any[] }[] }} input
 */
export const compareSurvivors = ({ report, accepted }) => {
	const invalid = [];
	const budget = new Map();
	for (const { file, survivors } of accepted) {
		for (const entry of survivors) {
			if (
				!survivorKinds.includes(entry.kind) ||
				typeof entry.reason !== "string" ||
				entry.reason.trim() === ""
			) {
				invalid.push({ file, ...entry });
				continue;
			}
			const key = keyOf(file, entry.mutator, entry.original, entry.replacement);
			const slot = budget.get(key) ?? { file, entry, left: 0 };
			slot.left += entry.count ?? 1;
			budget.set(key, slot);
		}
	}

	const unexplained = [];
	for (const [file, { source, mutants }] of Object.entries(report.files)) {
		for (const mutant of mutants) {
			if (!unsettled.has(mutant.status)) {
				continue;
			}
			const original = originalCode(source, mutant.location);
			const replacement = oneLine(mutant.replacement);
			const slot = budget.get(
				keyOf(file, mutant.mutatorName, original, replacement),
			);
			if (slot && slot.left > 0) {
				slot.left -= 1;
				continue;
			}
			unexplained.push({
				file,
				line: mutant.location.start.line,
				mutator: mutant.mutatorName,
				original,
				replacement,
				status: mutant.status,
			});
		}
	}

	const stale = [...budget.values()]
		.filter((slot) => slot.left > 0)
		.map(({ file, entry }) => ({ file, ...entry }));

	return { unexplained, stale, invalid };
};
