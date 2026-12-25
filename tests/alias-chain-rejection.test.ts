import { describe, expect, it, vi } from "vitest";
import {
	ContainerBuilder,
	type DisposalError,
	type ServiceContainer,
} from "../src";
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
		} else if (form === "async") {
			// Each async factory returns a Promise of its own, with a report of
			// its own.
			expect([...reported, ...unhandled]).toContain(failure);
		} else if (lifetimes[0] === own) {
			// The disposal of the owner reports it, also for the open scope.
			expect(reported).toEqual([failure]);
			expect(unhandled).toEqual([]);
		} else {
			expect(reported).toEqual([]);
			expect(unhandled).toEqual([failure]);
		}
	});

	it.each([
		["together", true],
		["one after the other", false],
	] as const)("reaches only the disposal of the root when the scope and the root close %s", async (_, together) => {
		const failure = new Error("connect failed");
		const source = Promise.withResolvers<never>();
		const root = new ContainerBuilder()
			.registerSingletonFactory("pool", () => source.promise)
			.registerScopedFactory("db", ["pool"], (pool) => pool)
			.build();
		const scope = root.startScope();
		void scope.get("db");

		let reported: readonly unknown[] = [];
		const unhandled = await unhandledRejectionsOf(async () => {
			const scopeDisposal = scope.disposeAsync();
			if (!together) {
				await scopeDisposal;
			}
			const rootDisposal = root.disposeAsync().catch((error: unknown) => {
				reported = (error as DisposalError).errors;
			});
			source.reject(failure);
			await Promise.all([scopeDisposal, rootDisposal]);
		});

		expect(reported).toEqual([failure]);
		expect(unhandled).toEqual([]);
	});

	it.each([
		"the same copy",
		"another copy",
	])("reaches only the disposal of the source when a borrower from %s of the package passes it on", async (copy) => {
		if (copy === "another copy") {
			vi.resetModules();
		}
		const { ContainerBuilder: BorrowerBuilder } = await import("../src");
		const failure = new Error("connect failed");
		const pending = Promise.withResolvers<never>();
		const source = new ContainerBuilder()
			.registerSingletonFactory("pool", () => pending.promise)
			.build();
		const borrower = new BorrowerBuilder()
			.borrowSingletonFrom(source, "pool")
			.registerSingletonFactory("db", ["pool"], (pool) => pool)
			.build();
		void borrower.get("db");

		let reported: readonly unknown[] = [];
		const unhandled = await unhandledRejectionsOf(async () => {
			await borrower.disposeAsync();
			const disposal = source.disposeAsync().catch((error: unknown) => {
				reported = (error as DisposalError).errors;
			});
			pending.reject(failure);
			await disposal;
		});

		expect(reported).toEqual([failure]);
		expect(unhandled).toEqual([]);
	});

	it.each([
		0, 1, 2, 3, 4, 5, 6, 7, 8,
	])("reaches one channel when the disposal starts %i microtasks after it", async (turns) => {
		const failure = new Error("connect failed");
		const source = Promise.withResolvers<never>();
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => source.promise)
			.registerSingletonFactory("db", ["pool"], (pool) => pool)
			.build();
		void container.get("db");
		await new Promise((resolve) => setTimeout(resolve, 0));

		let reported: readonly unknown[] = [];
		const unhandled = await unhandledRejectionsOf(async () => {
			source.reject(failure);
			for (let turn = 0; turn < turns; turn++) {
				await null;
			}
			await container.disposeAsync().catch((error: unknown) => {
				reported = (error as DisposalError).errors;
			});
		});

		expect([...reported, ...unhandled]).toEqual([failure]);
	});

	it("does not reach the runtime when the root closes while an open scope creates the Promise", async () => {
		const failure = new Error("connect failed");
		const pending = Promise.withResolvers<never>();
		let disposal: Promise<void> | undefined;
		const root: ServiceContainer<{ connection: Promise<never> }> =
			new ContainerBuilder()
				.registerScopedFactory("connection", () => {
					disposal = root.disposeAsync();
					return pending.promise;
				})
				.build();
		const scope = root.startScope();

		const unhandled = await unhandledRejectionsOf(async () => {
			// The caller gets this error and never receives the Promise.
			expect(() => scope.get("connection")).toThrow();
			await disposal;
			pending.reject(failure);
		});

		expect(unhandled).toEqual([]);
	});
});
