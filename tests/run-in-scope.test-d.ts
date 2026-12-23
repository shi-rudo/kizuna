import { expectTypeOf } from "vitest";
import { ContainerBuilder } from "../src";

class Repository {
	find(): Promise<string> {
		return Promise.resolve("row");
	}
}

const container = new ContainerBuilder()
	.registerScoped("repository", Repository)
	.build();

// Sync and async work both give one Promise of the awaited result.
expectTypeOf(container.runInScope(() => 1)).toEqualTypeOf<Promise<number>>();
expectTypeOf(
	container.runInScope((scope) => scope.get("repository").find()),
).toEqualTypeOf<Promise<string>>();
expectTypeOf(
	container.runInScope(async (scope) => {
		await scope.get("repository").find();
	}),
).toEqualTypeOf<Promise<void>>();

// The scope has the registry of its container.
container.runInScope((scope) => {
	expectTypeOf(scope.get("repository")).toEqualTypeOf<Repository>();
	// @ts-expect-error - no registration has this key
	scope.get("missing");
});

// A scope has the method too.
container.startScope().runInScope((scope) => scope.get("repository"));
