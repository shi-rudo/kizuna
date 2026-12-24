import { describe, expect, it } from "vitest";
import { ContainerBuilder, type DisposalError } from "../src";
import { unhandledRejectionsOf } from "./support/unhandled-rejections";

type Lifetime = "Singleton" | "Scoped";

/** Each chain of lifetimes in which no singleton depends on a scoped service. */
const chains: Lifetime[][] = [1, 2, 3, 4].flatMap((length) =>
	Array.from({ length: length + 1 }, (_, singletons) => [
		...Array<Lifetime>(singletons).fill("Singleton"),
		...Array<Lifetime>(length - singletons).fill("Scoped"),
	]),
);

const cases = chains.flatMap((chain) =>
	(["root", "scope"] as const).flatMap((disposed) =>
		["direct", "async"].map((form) => ({
			chain: chain.join(" > "),
			lifetimes: chain,
			disposed,
			form,
		})),
	),
);

describe("a rejection behind a chain of aliases", () => {
	it.each(
		cases,
	)("reaches one channel: $chain, $form, disposed: $disposed", async ({
		lifetimes,
		disposed,
		form,
	}) => {
		const failure = new Error("connect failed");
		const source = Promise.withResolvers<never>();
		// The key depends on the position, so the builder has no fixed registry.
		let builder: any = new ContainerBuilder();
		lifetimes.forEach((lifetime, position) => {
			builder =
				position === 0
					? builder[`register${lifetime}Factory`]("0", () => source.promise)
					: builder[`register${lifetime}Factory`](
							`${position}`,
							[`${position - 1}`],
							form === "async"
								? async (value: unknown) => value
								: (value: unknown) => value,
						);
		});
		const root = builder.build();
		const scope = root.startScope();
		const container = disposed === "root" ? root : scope;
		scope.get(`${lifetimes.length - 1}`);

		let reported: readonly unknown[] = [];
		const unhandled = await unhandledRejectionsOf(async () => {
			const disposal = container.disposeAsync().catch((error: unknown) => {
				reported = (error as DisposalError).errors;
			});
			source.reject(failure);
			await disposal;
		});

		const own = disposed === "root" ? "Singleton" : "Scoped";
		if (lifetimes.every((lifetime) => lifetime === own)) {
			// The container owns the whole chain, so its disposal reports it.
			expect(reported).toContain(failure);
			expect(unhandled).toEqual([]);
		} else {
			expect([...reported, ...unhandled]).toContain(failure);
		}
	});
});
