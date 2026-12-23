# Mutation test

`pnpm test:mutation` changes the code in `src/` in small ways, one mutant at a
time, and runs the tests against each mutant (`stryker.config.mjs`,
`vitest.mutation.config.ts`). A mutant that no test fails on survives.

Then `scripts/check-mutation-report.mjs` compares the survivors with the
entries in `accepted/`. The run fails when:

- a mutant survives, is not covered by any test, or is skipped by a comment in
  the source, and no entry explains it, or
- an entry explains no surviving mutant (the entry is stale), or
- an entry has no valid `kind`, `reason`, `context`, or `count`, or
- an entry fits more mutants than its `count` (it is ambiguous).

The check also lists the mutants that crashed the test run. They do not fail
the check, because no assertion decided them; read them anyway.

To check a run over some files, run `pnpm build`, then
`pnpm exec stryker run --mutate <files>`, then
`node scripts/check-mutation-report.mjs --only-reported-files`. The check
skips the entries of files that the run did not mutate, but still reports
invalid entries. Mutate whole files: with a line range, the entries of that
file outside the range show as stale. The full run does not use the option,
so the entries of a removed or renamed file show as stale.

The script builds the package first. Some tests start fixtures in a child
process, and the fixtures import `dist/`. A mutant in `src/` does not reach
them, so a mutant that only such a fixture covers survives. Kill it with a
test that runs in the test process; do not accept it as `equivalent`.

## When a mutant survives

1. Write a test that fails on the mutant, through the public API.
2. If the code that the mutant changes has no effect, remove the code.
3. Only if neither is possible, add an entry.

## Entries

There is one file per source file, for example
`accepted/core-scopes-cached-instance.json`:

```json
{
	"file": "src/core/scopes/cached-instance.ts",
	"survivors": [
		{
			"mutator": "StringLiteral",
			"original": "\"not open\"",
			"replacement": "\"\"",
			"context": ["}", "throw new Error(\"not open\");", "}"],
			"kind": "message",
			"reason": "Callers branch on the error code, not on the message."
		}
	]
}
```

`original` is the mutated code on one line, with whitespace collapsed.
`context` is the source line on which the mutant starts, with the nearest
non-blank line before and after it, so an entry does not move to the same
mutant at another place when tests change. If an entry still fits more
mutants than its `count`, the check fails and lists it as ambiguous. Then
add `occurrence` from the output of the check: the position of the mutant
among the identical ones in the file, counted from 1 in file order. The entry
then fits only that mutant. Copy `mutator`, `original`,
`replacement`, and `context` from the output of the check. An optional
`count` (a positive integer) explains more than one identical mutant.

| `kind` | Use it when |
| --- | --- |
| `equivalent` | No caller can observe a difference. The reason says why. |
| `message` | Only the text of an error or diagnostic message changes. |
| `performance` | Only the speed changes, not the result. |

## Last full run

The run of December 18, 2026, over commit `f371ac5` changed the code in 2,532
places. The tests caught 2,305 of these changes, and the other 227 have an entry. An
entry is not a proof: a reviewer reads each reason.
