type IsUnion<T, Whole = T> = T extends Whole
	? [Whole] extends [T]
		? false
		: true
	: never;

/**
 * A mapped type gets a required property only for a fixed string literal.
 * `string` and open patterns such as `` `k${number}` `` or `` `${number}px` ``
 * give index signatures, which an empty object satisfies.
 */
type IsFixedStringLiteral<K extends string> = [K] extends [never]
	? false
	: true extends IsUnion<K>
		? false
		: {} extends { [P in K]: unknown }
			? false
			: true;

/** Keeps one fixed string literal and rejects broad or multi-value key types. */
export type LiteralServiceKey<K extends string> =
	IsFixedStringLiteral<K> extends true ? K : never;
