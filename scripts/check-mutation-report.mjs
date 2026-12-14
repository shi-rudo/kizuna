// Fails when a mutant survives that tests/mutation/accepted does not explain,
// or when an accepted entry no longer matches a surviving mutant.
// Usage: node scripts/check-mutation-report.mjs [report.json]
import { readFileSync } from "node:fs";
import { compareSurvivors, readAcceptedSurvivors } from "./mutation-report.mjs";

const reportPath = process.argv[2] ?? "reports/mutation/mutation.json";
const acceptedDir = "tests/mutation/accepted";

const report = JSON.parse(readFileSync(reportPath, "utf8"));
const accepted = readAcceptedSurvivors(acceptedDir);

const { unexplained, stale, invalid, crashed, ambiguous } = compareSurvivors({
	report,
	accepted,
});

const print = (title, rows) => {
	if (rows.length === 0) {
		return;
	}
	console.error(`${title} (${rows.length}):`);
	for (const row of rows) {
		console.error(`  ${JSON.stringify(row)}`);
	}
};

print("Surviving mutants without an accepted entry", unexplained);
print("Accepted entries without a surviving mutant", stale);
print(
	"Accepted entries without a valid kind, reason, context, or count",
	invalid,
);
// A crash is not a failed assertion. It does not fail the check, but it is
// listed so that a reviewer sees which mutants no test decided.
print("Mutants that crashed the test run (not counted)", crashed);
// An ambiguous entry fits a mutant at another place too. Explain the places
// one by one with a count, or kill the mutants.
print("Accepted entries that fit more mutants than their count", ambiguous);

if (unexplained.length + stale.length + invalid.length + ambiguous.length > 0) {
	process.exitCode = 1;
} else {
	console.log("Every surviving mutant has an accepted entry.");
}
