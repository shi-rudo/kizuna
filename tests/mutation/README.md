# Mutation test

`pnpm test:mutation` changes the code in `src/` in small ways, one mutant at a
time, and runs the tests against each mutant (`stryker.config.mjs`,
`vitest.mutation.config.ts`). A mutant that no test fails on survives.

Then `scripts/check-mutation-report.mjs` compares the survivors with the
entries in `accepted/`. The run fails when:

- a mutant survives and no entry explains it, or
- an entry explains no surviving mutant (the entry is stale), or
- an entry has no valid `kind` or no `reason`.

Run `pnpm build` first: some tests run fixtures against `dist/`.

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
			"kind": "message",
			"reason": "Callers branch on the error code, not on the message."
		}
	]
}
```

`original` is the mutated code on one line, with whitespace collapsed. Copy
`mutator`, `original`, and `replacement` from the output of the check. An
optional `count` explains more than one identical mutant.

| `kind` | Use it when |
| --- | --- |
| `equivalent` | No caller can observe a difference. The reason says why. |
| `message` | Only the text of an error or diagnostic message changes. |
| `performance` | Only the speed changes, not the result. |
