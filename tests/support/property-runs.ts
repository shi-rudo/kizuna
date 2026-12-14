import type { Parameters } from "fast-check";

/**
 * The fixed seed of the suite. CI checks the same cases in every run, so a pull
 * request fails only for its own change. The property search workflow
 * explores random seeds with many more runs.
 */
export const suiteSeed = 20_261_214;

/**
 * The run options of the property tests. A failure prints its seed and path,
 * and a failed command sequence also prints a `replayPath`. Replay it with the
 * same values:
 *
 *   KIZUNA_PBT_SEED=<seed> KIZUNA_PBT_PATH=<path> \
 *   KIZUNA_PBT_REPLAY=<replayPath> pnpm vitest run <file>
 *
 * `KIZUNA_PBT_RANDOM=1` draws a random seed instead of the suite seed.
 * `KIZUNA_PBT_RUNS` sets the number of runs. A long search needs a longer test
 * timeout, for example `--testTimeout=600000`.
 */
export function propertyRuns<T>(defaultRuns: number): Parameters<T> {
	const seed = process.env.KIZUNA_PBT_SEED;
	const path = process.env.KIZUNA_PBT_PATH;
	const runs = process.env.KIZUNA_PBT_RUNS;
	const random = process.env.KIZUNA_PBT_RANDOM === "1";
	const numRuns = runs === undefined ? defaultRuns : Number(runs);
	// A value such as "20,000" or "0" would run no case and still pass.
	if (!Number.isSafeInteger(numRuns) || numRuns < 1) {
		throw new Error(
			`KIZUNA_PBT_RUNS must be a positive integer, received '${runs}'`,
		);
	}
	return {
		numRuns,
		...(seed !== undefined
			? { seed: Number(seed) }
			: random
				? {}
				: { seed: suiteSeed }),
		...(path === undefined ? {} : { path }),
	};
}

/** The `replayPath` of a failed command sequence, for `fc.commands()`. */
export function commandReplayPath(): { replayPath?: string } {
	const replayPath = process.env.KIZUNA_PBT_REPLAY;
	return replayPath === undefined ? {} : { replayPath };
}
