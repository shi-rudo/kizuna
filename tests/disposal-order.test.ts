import { describe, expect, it } from "vitest";
import { ContainerBuilder } from "../src/api/container-builder";

/** A value whose async cleanup hook records its name when it starts. */
const recordedAsync = (name: string, events: string[]) => ({
	async [Symbol.asyncDispose](): Promise<void> {
		events.push(name);
	},
});

/** A value whose async cleanup hook records its start and waits for a gate. */
const gatedAsync = (name: string, events: string[]) => {
	let finish: () => void = () => undefined;
	const gate = new Promise<void>((resolve) => {
		finish = resolve;
	});
	return {
		finish: () => finish(),
		value: {
			async [Symbol.asyncDispose](): Promise<void> {
				events.push(`${name}:start`);
				await gate;
				events.push(`${name}:end`);
			},
		},
	};
};

const flushMicrotasks = async (): Promise<void> => {
	for (let round = 0; round < 20; round++) {
		await Promise.resolve();
	}
};

describe("dependency-aware disposal order", () => {
	it("disposes a consumer before its dependency", () => {
		const events: string[] = [];

		class Dependency {
			dispose(): void {
				events.push("dependency");
			}
		}

		class Consumer {
			constructor(readonly dependency: Dependency) {}

			dispose(): void {
				events.push("consumer");
			}
		}

		const container = new ContainerBuilder()
			.registerSingleton("dependency", Dependency)
			.registerSingleton("consumer", Consumer, ["dependency"])
			.build();

		container.get("consumer");
		container.dispose();

		expect(events).toEqual(["consumer", "dependency"]);
	});

	it("waits for async consumers before starting dependency cleanup", async () => {
		const events: string[] = [];
		let finishConsumer!: () => void;
		const consumerGate = new Promise<void>((resolve) => {
			finishConsumer = resolve;
		});

		class Dependency {
			async dispose(): Promise<void> {
				events.push("dependency:start");
			}
		}

		class Consumer {
			constructor(readonly dependency: Dependency) {}

			async dispose(): Promise<void> {
				events.push("consumer:start");
				await consumerGate;
				events.push("consumer:end");
			}
		}

		const container = new ContainerBuilder()
			.registerSingleton("dependency", Dependency)
			.registerSingleton("consumer", Consumer, ["dependency"])
			.build();

		container.get("consumer");
		const disposal = container.disposeAsync();

		await Promise.resolve();
		expect(events).toEqual(["consumer:start"]);

		finishConsumer();
		await disposal;

		expect(events).toEqual([
			"consumer:start",
			"consumer:end",
			"dependency:start",
		]);
	});

	it("waits for every async consumer of one dependency", async () => {
		const events: string[] = [];
		let finishFirst!: () => void;
		let finishSecond!: () => void;
		const firstGate = new Promise<void>((resolve) => {
			finishFirst = resolve;
		});
		const secondGate = new Promise<void>((resolve) => {
			finishSecond = resolve;
		});

		class Dependency {
			async dispose(): Promise<void> {
				events.push("dependency");
			}
		}

		class FirstConsumer {
			constructor(readonly dependency: Dependency) {}

			async dispose(): Promise<void> {
				events.push("first:start");
				await firstGate;
				events.push("first:end");
			}
		}

		class SecondConsumer {
			constructor(readonly dependency: Dependency) {}

			async dispose(): Promise<void> {
				events.push("second:start");
				await secondGate;
				events.push("second:end");
			}
		}

		const container = new ContainerBuilder()
			.registerSingleton("dependency", Dependency)
			.registerSingleton("first", FirstConsumer, ["dependency"])
			.registerSingleton("second", SecondConsumer, ["dependency"])
			.build();

		container.get("first");
		container.get("second");
		const disposal = container.disposeAsync();

		await Promise.resolve();
		expect(events).toEqual(["first:start", "second:start"]);

		finishFirst();
		await Promise.resolve();
		expect(events).not.toContain("dependency");

		finishSecond();
		await disposal;
		expect(events).toEqual([
			"first:start",
			"second:start",
			"first:end",
			"second:end",
			"dependency",
		]);
	});

	it("does not delay a dependency for unrelated async cleanup", async () => {
		const events: string[] = [];
		let finishUnrelated!: () => void;
		const unrelatedGate = new Promise<void>((resolve) => {
			finishUnrelated = resolve;
		});

		class Dependency {
			async dispose(): Promise<void> {
				events.push("dependency");
			}
		}

		class Consumer {
			constructor(readonly dependency: Dependency) {}

			async dispose(): Promise<void> {
				events.push("consumer");
			}
		}

		class Unrelated {
			async dispose(): Promise<void> {
				events.push("unrelated:start");
				await unrelatedGate;
				events.push("unrelated:end");
			}
		}

		const container = new ContainerBuilder()
			.registerSingleton("dependency", Dependency)
			.registerSingleton("consumer", Consumer, ["dependency"])
			.registerSingleton("unrelated", Unrelated)
			.build();

		container.get("consumer");
		container.get("unrelated");
		const disposal = container.disposeAsync();

		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(events).toContain("dependency");
		expect(events).not.toContain("unrelated:end");

		finishUnrelated();
		await disposal;
	});

	it("includes consumers from multi-registrations in the disposal graph", () => {
		const events: string[] = [];

		class Dependency {
			dispose(): void {
				events.push("dependency");
			}
		}

		class Consumer {
			constructor(readonly dependency: Dependency) {}

			dispose(): void {
				events.push("consumer");
			}
		}

		const container = new ContainerBuilder()
			.registerSingleton("dependency", Dependency)
			.addSingleton("consumers", Consumer, ["dependency"])
			.build();

		container.getAll("consumers");
		container.dispose();

		expect(events).toEqual(["consumer", "dependency"]);
	});

	it("disposes every service behind a multi-registration dependency after its consumer", () => {
		const events: string[] = [];

		class FirstDependency {
			dispose(): void {
				events.push("first-dependency");
			}
		}

		class SecondDependency {
			dispose(): void {
				events.push("second-dependency");
			}
		}

		class Consumer {
			constructor(readonly dependencies: readonly unknown[]) {}

			dispose(): void {
				events.push("consumer");
			}
		}

		const container = new ContainerBuilder()
			.addSingleton("dependencies", FirstDependency)
			.addSingleton("dependencies", SecondDependency)
			.registerSingleton("consumer", Consumer, ["dependencies"])
			.build();

		container.get("consumer");
		container.dispose();

		// The constructor creates the first dependency first, so it goes last.
		expect(events).toEqual([
			"consumer",
			"second-dependency",
			"first-dependency",
		]);
	});

	it("disposes the unrelated service created last first", () => {
		const events: string[] = [];

		class First {
			dispose(): void {
				events.push("first");
			}
		}

		class Second {
			dispose(): void {
				events.push("second");
			}
		}

		class Third {
			dispose(): void {
				events.push("third");
			}
		}

		const container = new ContainerBuilder()
			.addSingleton("first-services", First)
			.registerSingleton("second", Second)
			.addSingleton("third-services", Third)
			.build();

		container.get("second");
		container.getAll("third-services");
		container.getAll("first-services");
		container.dispose();

		expect(events).toEqual(["first", "third", "second"]);
	});

	it("preserves dependency order in a child scope", () => {
		const events: string[] = [];

		class Dependency {
			dispose(): void {
				events.push("dependency");
			}
		}

		class Consumer {
			constructor(readonly dependency: Dependency) {}

			dispose(): void {
				events.push("consumer");
			}
		}

		const container = new ContainerBuilder()
			.registerScoped("dependency", Dependency)
			.registerScoped("consumer", Consumer, ["dependency"])
			.build();
		const scope = container.startScope();

		scope.get("consumer");
		scope.dispose();

		expect(events).toEqual(["consumer", "dependency"]);
	});

	it("does not hang when registration metadata contains a cycle", () => {
		class First {
			constructor(readonly second: unknown) {}
		}

		class Second {
			constructor(readonly first: unknown) {}
		}

		const container = new ContainerBuilder()
			.registerSingleton("first", First, ["second"])
			.registerSingleton("second", Second, ["first"])
			.build({ validation: "deferred" });

		expect(() => container.dispose()).not.toThrow();
	});

	it("does not hang during async disposal of cyclic metadata", async () => {
		class First {
			constructor(readonly second: unknown) {}
		}

		class Second {
			constructor(readonly first: unknown) {}
		}

		const container = new ContainerBuilder()
			.registerSingleton("first", First, ["second"])
			.registerSingleton("second", Second, ["first"])
			.build({ validation: "deferred" });

		await expect(container.disposeAsync()).resolves.toBeUndefined();
	});

	it("keeps dependency-aware disposal idempotent", async () => {
		const events: string[] = [];

		class Dependency {
			async dispose(): Promise<void> {
				events.push("dependency");
			}
		}

		class Consumer {
			constructor(readonly dependency: Dependency) {}

			async dispose(): Promise<void> {
				events.push("consumer");
			}
		}

		const container = new ContainerBuilder()
			.registerSingleton("dependency", Dependency)
			.registerSingleton("consumer", Consumer, ["dependency"])
			.build();

		container.get("consumer");
		await container.disposeAsync();
		await container.disposeAsync();

		expect(events).toEqual(["consumer", "dependency"]);
	});
});

describe("disposal plan order", () => {
	it("disposes a container without registrations", async () => {
		expect(() => new ContainerBuilder().build().dispose()).not.toThrow();
		await expect(
			new ContainerBuilder().build().disposeAsync(),
		).resolves.toBeUndefined();
	});

	it("disposes a service whose declared dependency has no registration", async () => {
		const events: string[] = [];
		const build = () =>
			new ContainerBuilder()
				.registerSingletonFactory(
					"consumer",
					() => ({
						dispose(): void {
							events.push("consumer");
						},
					}),
					"missing" as never,
				)
				.build({ validation: "deferred" });

		const syncContainer = build();
		syncContainer.get("consumer");
		syncContainer.dispose();
		const asyncContainer = build();
		asyncContainer.get("consumer");
		await asyncContainer.disposeAsync();

		expect(events).toEqual(["consumer", "consumer"]);
	});

	it("starts the cleanups of a circular group in registration order", async () => {
		const events: string[] = [];
		const container = new ContainerBuilder()
			.registerSingletonFactory(
				"first",
				() => recordedAsync("first", events),
				"second" as never,
			)
			.registerSingletonFactory(
				"second",
				() => recordedAsync("second", events),
				"third" as never,
			)
			.registerSingletonFactory(
				"third",
				() => recordedAsync("third", events),
				"first",
			)
			.build({ validation: "deferred" });
		container.get("third");
		container.get("second");
		container.get("first");

		await container.disposeAsync();

		expect(events).toEqual(["first", "second", "third"]);
	});

	it("starts the dependencies of a consumer in registration order, not in declaration order", async () => {
		const events: string[] = [];
		const container = new ContainerBuilder()
			.registerSingletonFactory("first", () => recordedAsync("first", events))
			.registerSingletonFactory("second", () => recordedAsync("second", events))
			.registerSingletonFactory(
				"consumer",
				() => recordedAsync("consumer", events),
				"second",
				"first",
			)
			.build();
		container.get("first");
		container.get("second");
		container.get("consumer");

		await container.disposeAsync();

		expect(events).toEqual(["consumer", "first", "second"]);
	});

	it("cleans up every member of a circular group that a scope created, in registration order", async () => {
		const events: string[] = [];
		const container = new ContainerBuilder()
			.registerScopedFactory(
				"first",
				() => recordedAsync("first", events),
				"second" as never,
			)
			.registerScopedFactory(
				"second",
				() => recordedAsync("second", events),
				"first",
			)
			.build({ validation: "deferred" });
		const scope = container.startScope();
		scope.get("second");
		scope.get("first");

		await scope.disposeAsync();

		expect(events).toEqual(["first", "second"]);
	});

	it("starts a circular group of a scope at the registration of its first member, also one the scope did not create", async () => {
		const events: string[] = [];
		const container = new ContainerBuilder()
			.registerScopedFactory(
				"first",
				() => recordedAsync("first", events),
				"third" as never,
			)
			.registerScopedFactory("second", () => recordedAsync("second", events))
			.registerScopedFactory(
				"third",
				() => recordedAsync("third", events),
				"first",
			)
			.build({ validation: "deferred", maxAsyncDisposalConcurrency: 1 });
		const scope = container.startScope();
		scope.get("second");
		scope.get("third");

		await scope.disposeAsync();

		// The group of "third" counts from "first", which comes before "second".
		expect(events).toEqual(["third", "second"]);
	});

	it("starts the dependencies of a scoped consumer in registration order", async () => {
		const events: string[] = [];
		const container = new ContainerBuilder()
			.registerScopedFactory("first", () => recordedAsync("first", events))
			.registerScopedFactory("second", () => recordedAsync("second", events))
			.registerScopedFactory(
				"consumer",
				() => recordedAsync("consumer", events),
				"second",
				"first",
			)
			.build();
		const scope = container.startScope();
		scope.get("first");
		scope.get("second");
		scope.get("consumer");

		await scope.disposeAsync();

		expect(events).toEqual(["consumer", "first", "second"]);
	});

	it("keeps a scope's order through a dependency that the scope did not create", async () => {
		const events: string[] = [];
		const consumer = gatedAsync("consumer", events);
		const container = new ContainerBuilder()
			.registerScopedFactory("dependency", () =>
				recordedAsync("dependency", events),
			)
			.registerScopedFactory("middle", () => ({}), "dependency")
			.registerScopedFactory("consumer", () => consumer.value, "middle")
			.build();
		const scope = container.startScope();
		scope.get("dependency");
		scope.get("consumer");

		const disposal = scope.disposeAsync();
		await flushMicrotasks();
		expect(events).toEqual(["consumer:start"]);

		consumer.finish();
		await disposal;
		expect(events).toEqual(["consumer:start", "consumer:end", "dependency"]);
	});
});
