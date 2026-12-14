// Fails when a mutant survives that tests/mutation/accepted does not explain,
// or when an accepted entry no longer matches a surviving mutant.
// Usage: node scripts/check-mutation-report.mjs [report.json]
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { compareSurvivors } from "./mutation-report.mjs";

const reportPath = process.argv[2] ?? "reports/mutation/mutation.json";
const acceptedDir = "tests/mutation/accepted";

const report = JSON.parse(readFileSync(reportPath, "utf8"));
const accepted = readdirSync(acceptedDir)
	.filter((name) => name.endsWith(".json"))
	.map((name) => JSON.parse(readFileSync(join(acceptedDir, name), "utf8")));

const { unexplained, stale, invalid } = compareSurvivors({ report, accepted });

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
print("Accepted entries without a valid kind or reason", invalid);

if (unexplained.length + stale.length + invalid.length > 0) {
	process.exitCode = 1;
} else {
	console.log("Every surviving mutant has an accepted entry.");
}
