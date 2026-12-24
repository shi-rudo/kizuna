import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

declare const Bun: { gc(force: boolean): void } | undefined;

/**
 * Returns the gc() function of the runtime. On Node.js without --expose-gc,
 * a new context created after the flag is set has it. Bun ignores the flag
 * and has its own function.
 */
export const garbageCollector = (): (() => void) => {
	const exposed = (globalThis as { gc?: () => void }).gc;
	if (typeof exposed === "function") {
		return exposed;
	}
	if (typeof Bun !== "undefined") {
		return () => Bun?.gc(true);
	}
	setFlagsFromString("--expose-gc");
	return runInNewContext("gc") as () => void;
};
