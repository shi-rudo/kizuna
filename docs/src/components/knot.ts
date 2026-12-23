type Point = readonly [x: number, y: number];

/** A part of one cord. It contains one crossing, where it lies over or under. */
export interface KnotPiece {
	over: boolean;
	/** The position of the piece on the whole cord, from 0 to 1. */
	start: number;
	length: number;
	/** The middle line, for the gap around a cord that lies on top. */
	middle: string;
	/** One path for each strand of the cord. */
	strands: string[];
}

/** Draws a smooth line through the points (centripetal Catmull-Rom spline). */
function smooth(points: readonly Point[], steps: number): Point[] {
	const line: Point[] = [];
	const mirror = (a: Point, b: Point): Point => [
		2 * a[0] - b[0],
		2 * a[1] - b[1],
	];
	const all = [
		mirror(points[0]!, points[1]!),
		...points,
		mirror(points.at(-1)!, points.at(-2)!),
	];
	const mix = (a: Point, b: Point, from: number, to: number, t: number): Point =>
		[0, 1].map(
			(axis) =>
				((to - t) * a[axis]! + (t - from) * b[axis]!) / (to - from),
		) as unknown as Point;

	for (let i = 1; i < all.length - 2; i++) {
		const [a, b, c, d] = all.slice(i - 1, i + 3) as [Point, Point, Point, Point];
		const t1 = Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1]));
		const t2 = t1 + Math.sqrt(Math.hypot(c[0] - b[0], c[1] - b[1]));
		const t3 = t2 + Math.sqrt(Math.hypot(d[0] - c[0], d[1] - c[1]));
		for (let step = 0; step < steps; step++) {
			const t = t1 + ((t2 - t1) * step) / steps;
			const ab = mix(a, b, 0, t1, t);
			const bc = mix(b, c, t1, t2, t);
			const cd = mix(c, d, t2, t3, t);
			line.push(mix(mix(ab, bc, 0, t2, t), mix(bc, cd, t1, t3, t), t1, t2, t));
		}
	}
	line.push(points.at(-1)!);
	return line;
}

/** Finds each index of the line where the line crosses itself. */
function crossings(line: readonly Point[]): number[] {
	const found: number[] = [];
	const side = (a: Point, b: Point, p: Point) =>
		(b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
	for (let i = 0; i < line.length - 1; i++) {
		for (let j = i + 2; j < line.length - 1; j++) {
			const [a, b, c, d] = [line[i]!, line[i + 1]!, line[j]!, line[j + 1]!];
			if (
				side(a, b, c) * side(a, b, d) < 0 &&
				side(c, d, a) * side(c, d, b) < 0
			) {
				found.push(i, j);
			}
		}
	}
	return found.sort((a, b) => a - b);
}

/**
 * Ties a flat knot. The cord goes over and under in turn, so the pieces between
 * two crossings are enough to draw it: first each piece below, then each above.
 */
export function tieKnot(
	points: readonly Point[],
	strandCount: number,
	strandDistance: number,
): KnotPiece[] {
	const line = smooth(points, 40);
	const last = line.length - 1;
	const at = crossings(line);
	const cuts = [
		0,
		...at.slice(1).map((index, i) => Math.round((index + at[i]!) / 2)),
		last,
	];

	const path = (from: number, to: number, offset: number) =>
		line
			.slice(from, to + 1)
			.map(([x, y], i) => {
				const before = line[Math.max(0, from + i - 1)]!;
				const after = line[Math.min(last, from + i + 1)]!;
				const [dx, dy] = [after[0] - before[0], after[1] - before[1]];
				const size = Math.hypot(dx, dy);
				return `${(x - (dy / size) * offset).toFixed(1)} ${(y + (dx / size) * offset).toFixed(1)}`;
			})
			.join("L");

	return cuts.slice(1).map((cut, i) => {
		const from = cuts[i]!;
		// One more step closes the hairline between two pieces.
		const to = Math.min(last, cut + 1);
		return {
			over: i % 2 === 0,
			start: from / last,
			length: (to - from) / last,
			// Shorter than the strands, so that it does not cut the next piece.
			middle: `M${path(from + 3, to - 3, 0)}`,
			strands: Array.from(
				{ length: strandCount },
				(_, strand) =>
					`M${path(from, to, (strand - (strandCount - 1) / 2) * strandDistance)}`,
			),
		};
	});
}
