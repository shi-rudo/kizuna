import type { Parameters } from "fast-check";

/**
 * The run options of the property tests. A failure prints its seed and path,
 * and a failed command sequence also prints a `replayPath`. Replay it with the
 * same values:
 *
 *   KIZUNA_PBT_SEED=<seed> KIZUNA_PBT_PATH=<path> \
 *   KIZUNA_PBT_REPLAY=<replayPath> pnpm vitest run <file>
 *
 * `KIZUNA_PBT_RUNS` sets the number of runs, for a longer local search. A long
 * search needs a longer test timeout, for example `--testTimeout=600000`.
 */
export function propertyRuns<T>(defaultRuns: number): Parameters<T> {
	const seed = process.env.KIZUNA_PBT_SEED;
	const path = process.env.KIZUNA_PBT_PATH;
	const runs = process.env.KIZUNA_PBT_RUNS;
	return {
		numRuns: runs === undefined ? defaultRuns : Number(runs),
		...(seed === undefined ? {} : { seed: Number(seed) }),
		...(path === undefined ? {} : { path }),
	};
}

/** The `replayPath` of a failed command sequence, for `fc.commands()`. */
export function commandReplayPath(): { replayPath?: string } {
	const replayPath = process.env.KIZUNA_PBT_REPLAY;
	return replayPath === undefined ? {} : { replayPath };
}
