import { describe, expect, it } from "vitest";
import {
	ContainerBuilder,
	InvalidBuildOptionsError,
	ScopeRequiredError,
} from "../src";

/** A transaction that records whether it was released. */
const transaction = () => ({
	released: false,
	dispose(): void {
		this.released = true;
	},
});

const catchError = (resolve: () => unknown): unknown => {
	try {
		resolve();
	} catch (error) {
		return error;
	}
	throw new Error("expected the resolution to fail");
};

describe("a scoped service resolved through the root", () => {
	it("is rejected with the scoped key", () => {
		const root = new ContainerBuilder()
			.registerScopedFactory("tx", transaction)
			.build();

		const error = catchError(() => root.get("tx"));

		expect(error).toBeInstanceOf(ScopeRequiredError);
		expect(error).toMatchObject({
			code: "SCOPE_REQUIRED",
			name: "ScopeRequiredError",
			chain: ["tx"],
		});
	});

	it("is rejected when a transient that the root resolves depends on it", () => {
		const root = new ContainerBuilder()
			.registerScopedFactory("tx", transaction)
			.registerTransientFactory("orders", ["tx"], (tx) => ({ tx }))
			.build();

		const error = catchError(() => root.get("orders"));

		expect(error).toBeInstanceOf(ScopeRequiredError);
		expect(error).toMatchObject({ chain: ["orders", "tx"] });
	});

	it("is rejected when a transient looks it up through the root", () => {
		const root = new ContainerBuilder()
			.registerScopedFactory("tx", transaction)
			.registerTransientFactory("orders", (current) => ({
				tx: current.get("tx"),
			}))
			.build();

		expect(catchError(() => root.get("orders"))).toBeInstanceOf(
			ScopeRequiredError,
		);
	});

	it("is rejected as a member of a multi-registration key", () => {
		const root = new ContainerBuilder()
			.addSingletonFactory("handlers", () => ({ kind: "shared" }))
			.addScopedFactory("handlers", () => ({ kind: "request" }))
			.build();

		const error = catchError(() => root.getAll("handlers"));

		expect(error).toBeInstanceOf(ScopeRequiredError);
		expect(error).toMatchObject({ chain: ["handlers"] });
	});

	it("leaves the root without a cached value", () => {
		let created = 0;
		const root = new ContainerBuilder()
			.registerScopedFactory("tx", () => {
				created++;
				return transaction();
			})
			.build();

		catchError(() => root.get("tx"));

		expect(created).toBe(0);
	});
});

describe("a scoped service resolved through a scope", () => {
	it("gives each scope its own value, also through a transient", () => {
		const root = new ContainerBuilder()
			.registerScopedFactory("tx", transaction)
			.registerTransientFactory("orders", ["tx"], (tx) => ({ tx }))
			.build();
		const first = root.startScope();
		const second = root.startScope();

		expect(first.get("orders").tx).toBe(first.get("tx"));
		expect(first.get("tx")).not.toBe(second.get("tx"));
	});
});

describe("the build option rootScopedServices", () => {
	it("keeps one scoped value in the root with 'allow'", () => {
		const root = new ContainerBuilder()
			.registerScopedFactory("tx", transaction)
			.build({ rootScopedServices: "allow" });

		const tx = root.get("tx");

		expect(root.get("tx")).toBe(tx);
		root.dispose();
		expect(tx.released).toBe(true);
	});

	it("rejects with 'reject', the default", () => {
		const root = new ContainerBuilder()
			.registerScopedFactory("tx", transaction)
			.build({ rootScopedServices: "reject" });

		expect(catchError(() => root.get("tx"))).toBeInstanceOf(ScopeRequiredError);
	});

	it("rejects an unsupported value", () => {
		const builder = new ContainerBuilder().registerScopedFactory(
			"tx",
			transaction,
		);

		const error = catchError(() =>
			builder.build({ rootScopedServices: "cache" as never }),
		);

		expect(error).toBeInstanceOf(InvalidBuildOptionsError);
		expect(error).toMatchObject({ option: "rootScopedServices" });
	});
});
