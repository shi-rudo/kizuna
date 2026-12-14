/**
 * Runs `run`, waits a few macrotasks for rejections to surface, and returns
 * the reasons of the unhandled rejections in that time. The other listeners
 * of the process, such as the one of the test runner, do not see them, so a
 * test can also expect an unhandled rejection.
 */
export async function unhandledRejectionsOf(
	run: () => unknown,
): Promise<unknown[]> {
	const reasons: unknown[] = [];
	const others = process.rawListeners("unhandledRejection");
	const record = (reason: unknown): void => {
		reasons.push(reason);
	};
	process.removeAllListeners("unhandledRejection");
	process.on("unhandledRejection", record);
	try {
		await run();
		for (let round = 0; round < 3; round++) {
			await new Promise((resolve) => setTimeout(resolve, 0));
		}
	} finally {
		process.off("unhandledRejection", record);
		for (const listener of others) {
			process.on(
				"unhandledRejection",
				listener as NodeJS.UnhandledRejectionListener,
			);
		}
	}
	return reasons;
}
