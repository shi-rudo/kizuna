import { sharedByCopies } from "./async-dispose.js";

/** Takes one received Promise back. */
export type TakeBack = () => void;

/**
 * The Promises that the running resolutions received. All copies of the
 * package share the log: one copy can borrow a Promise of another.
 */
/** @internal */
export const resolutions = sharedByCopies(
	"@shirudo/kizuna.resolutions.v1",
	() => ({
		open: 0,
		received: [] as TakeBack[],
	}),
);

/** Records a delivery while a resolution runs. @internal */
export function received(takeBack: TakeBack): void {
	if (resolutions.open > 0) {
		resolutions.received.push(takeBack);
	}
}

/** Starts a resolution and returns its place in the log. @internal */
export function beginResolution(): number {
	resolutions.open++;
	return resolutions.received.length;
}

/**
 * A failed resolution takes back what it received. A created value that is
 * cached keeps it. A transient value passes it on to the resolution around it.
 * The caller decrements `open` first.
 * @internal
 */
export function endResolution(
	start: number,
	failed: boolean,
	keeps: boolean,
): void {
	const log = resolutions.received;
	if (failed) {
		for (const takeBack of log.splice(start)) {
			takeBack();
		}
	} else if (keeps && log.length > start) {
		log.length = start;
	}
	// Outside every resolution nothing needs the log. Writing the length costs
	// time, also when nothing changes.
	if (resolutions.open === 0 && log.length > 0) {
		log.length = 0;
	}
}
