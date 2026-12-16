import { describe, expect, it } from "vitest";
import { ContainerBuilder } from "../src";

/** Records how many cleanups run at once. Each cleanup waits for one shared gate. */
const cleanupProbe = () => {
	let open: () => void = () => undefined;
	const gate = new Promise<void>((resolve) => {
		open = resolve;
	});
	const events: string[] = [];
	let running = 0;
	let mostRunning = 0;
	const resource = (name: string) => ({
		async [Symbol.asyncDispose](): Promise<void> {
			events.push(`start:${name}`);
			running++;
			mostRunning = Math.max(mostRunning, running);
			await gate;
			running--;
			events.push(`end:${name}`);
		},
	});
	return {
		events,
		get started() {
			return events.filter((event) => event.startsWith("start:")).length;
		},
		get mostRunning() {
			return mostRunning;
		},
		open: () => open(),
		resource,
	};
};

const flushMicrotasks = async (): Promise<void> => {
	for (let round = 0; round < 20; round++) {
		await Promise.resolve();
	}
};

const independentResources = (
	count: number,
	probe: ReturnType<typeof cleanupProbe>,
) => {
	const builder = new ContainerBuilder();
	for (let index = 0; index < count; index++) {
		builder.addSingletonFactory("resources", () =>
			probe.resource(`resource-${index}`),
		);
	}
	return builder;
};

describe("async cleanup concurrency", () => {
	it("starts every cleanup at once by default", async () => {
		const probe = cleanupProbe();
		const container = independentResources(40, probe).build();
		container.getAll("resources");
		const disposal = container.disposeAsync();

		await flushMicrotasks();

		expect(probe.started).toBe(40);
		probe.open();
		await disposal;
	});

	it("runs every cleanup beyond the limit", async () => {
		const probe = cleanupProbe();
		const container = independentResources(40, probe).build({
			maxAsyncDisposalConcurrency: 16,
		});
		container.getAll("resources");
		const disposal = container.disposeAsync();
		await flushMicrotasks();

		probe.open();

		await disposal;
		expect(probe.started).toBe(40);
		expect(probe.mostRunning).toBe(16);
	});

	it("uses the maxAsyncDisposalConcurrency build option", async () => {
		const probe = cleanupProbe();
		const container = independentResources(10, probe).build({
			maxAsyncDisposalConcurrency: 3,
		});
		container.getAll("resources");
		const disposal = container.disposeAsync();

		await flushMicrotasks();

		expect(probe.started).toBe(3);
		probe.open();
		await disposal;
	});

	it("applies the limit of the root container in a scope", async () => {
		const probe = cleanupProbe();
		const builder = new ContainerBuilder();
		for (let index = 0; index < 10; index++) {
			builder.addScopedFactory("sessions", () =>
				probe.resource(`session-${index}`),
			);
		}
		const container = builder.build({ maxAsyncDisposalConcurrency: 2 });
		const scope = container.startScope();
		scope.getAll("sessions");
		const disposal = scope.disposeAsync();

		await flushMicrotasks();

		expect(probe.started).toBe(2);
		probe.open();
		await disposal;
	});

	it("starts a cleanup within the disposeAsync() call when a slot is free", async () => {
		let started = false;
		const container = new ContainerBuilder()
			.registerSingletonFactory("resource", () => ({
				async [Symbol.asyncDispose](): Promise<void> {
					started = true;
				},
			}))
			.build();
		container.get("resource");

		const disposal = container.disposeAsync();

		expect(started).toBe(true);
		await disposal;
	});

	it("starts waiting cleanups in the order in which they became ready", async () => {
		const probe = cleanupProbe();
		const container = independentResources(4, probe).build({
			maxAsyncDisposalConcurrency: 1,
		});
		container.getAll("resources");
		probe.open();

		await container.disposeAsync();

		expect(probe.events.filter((event) => event.startsWith("start:"))).toEqual(
			["resource-0", "resource-1", "resource-2", "resource-3"].map(
				(name) => `start:${name}`,
			),
		);
	});

	it("still disposes a consumer before its dependency at a limit of 1", async () => {
		const probe = cleanupProbe();
		const container = new ContainerBuilder()
			.registerSingletonFactory("pool", () => probe.resource("pool"))
			.registerSingletonFactory(
				"repository",
				(current) => {
					current.get("pool");
					return probe.resource("repository");
				},
				"pool",
			)
			.registerSingletonFactory("cache", () => probe.resource("cache"))
			.build({ maxAsyncDisposalConcurrency: 1 });
		container.get("repository");
		container.get("cache");
		probe.open();

		await container.disposeAsync();

		expect(probe.events.indexOf("end:repository")).toBeLessThan(
			probe.events.indexOf("start:pool"),
		);
		expect(probe.mostRunning).toBe(1);
	});
});

/** A cleanup that holds its slot until the test finishes it. */
const holdingCleanup = (events: string[]) => {
	let finish: () => void = () => undefined;
	return {
		finish: () => finish(),
		value: {
			async [Symbol.asyncDispose](): Promise<void> {
				events.push("holder:start");
				await new Promise<void>((resolve) => {
					finish = resolve;
				});
				events.push("holder:end");
			},
		},
	};
};

const recordingValue = (name: string, events: string[]) => ({
	async [Symbol.asyncDispose](): Promise<void> {
		events.push(name);
	},
});

const settleMicrotasks = async (): Promise<void> => {
	for (let round = 0; round < 20; round++) {
		await Promise.resolve();
	}
};

describe("a cleanup with work waits for a slot", () => {
	it("waits for a slot for a Promise value", async () => {
		const events: string[] = [];
		const holder = holdingCleanup(events);
		const container = new ContainerBuilder()
			.registerSingletonFactory("holder", () => holder.value)
			.registerSingletonFactory("asyncValue", async () =>
				recordingValue("asyncValue", events),
			)
			.build({ maxAsyncDisposalConcurrency: 1 });
		container.get("holder");
		await container.get("asyncValue");

		const disposal = container.disposeAsync();
		await settleMicrotasks();
		const whileHolding = [...events];
		holder.finish();
		await disposal;

		expect(whileHolding).toEqual(["holder:start"]);
	});

	it.each([
		"singleton",
		"scoped",
	] as const)("reports a %s Promise that rejects while its cleanup waits for a slot", async (lifetime) => {
		const events: string[] = [];
		const holder = holdingCleanup(events);
		const pending = Promise.withResolvers<never>();
		const failure = new Error("connection refused");
		const builder = new ContainerBuilder().registerSingletonFactory(
			"holder",
			() => holder.value,
		);
		const container = (
			lifetime === "singleton"
				? builder.registerSingletonFactory("pending", () => pending.promise)
				: builder.registerScopedFactory("pending", () => pending.promise)
		).build({ maxAsyncDisposalConcurrency: 1, rootScopedServices: "allow" });
		container.get("holder");
		container.get("pending").catch(() => undefined);
		const disposal = container.disposeAsync().then(
			() => [],
			(error: AggregateError) => error.errors,
		);
		await settleMicrotasks();

		pending.reject(failure);
		await settleMicrotasks();
		holder.finish();

		expect(await disposal).toEqual([failure]);
	});

	it("waits for a slot for a factory that disposes its own container", async () => {
		const events: string[] = [];
		const holder = holdingCleanup(events);
		let disposal: Promise<void> = Promise.resolve();
		const container = new ContainerBuilder()
			.registerSingletonFactory("holder", () => holder.value)
			.registerSingletonFactory("late", (current) => {
				disposal = current.disposeAsync();
				return recordingValue("late", events);
			})
			.build({ maxAsyncDisposalConcurrency: 1 });
		container.get("holder");
		expect(() => container.get("late")).toThrow();

		await settleMicrotasks();
		const whileHolding = [...events];
		holder.finish();
		await disposal;

		expect(whileHolding).toEqual(["holder:start"]);
	});

	it("waits for a slot for a late value whose group starts after its consumer", async () => {
		const events: string[] = [];
		const holder = holdingCleanup(events);
		let disposal: Promise<void> = Promise.resolve();
		const container = new ContainerBuilder()
			.registerSingletonFactory("holder", () => holder.value)
			.registerSingletonFactory("late", (current) => {
				disposal = current.disposeAsync();
				return recordingValue("late", events);
			})
			.registerSingletonFactory("consumer", ["late"], () => ({}))
			.build({ maxAsyncDisposalConcurrency: 1 });
		container.get("holder");
		expect(() => container.get("consumer")).toThrow();

		await settleMicrotasks();
		const whileHolding = [...events];
		holder.finish();
		await disposal;

		expect(whileHolding).toEqual(["holder:start"]);
	});
});

describe("a cleanup hook behind a getter", () => {
	it("is read once and called once", async () => {
		let reads = 0;
		let calls = 0;
		const container = new ContainerBuilder()
			.registerSingletonFactory("resource", () => ({
				get dispose() {
					reads++;
					return reads === 1
						? () => {
								calls++;
							}
						: undefined;
				},
			}))
			.build({ maxAsyncDisposalConcurrency: 1 });
		container.get("resource");

		await container.disposeAsync();

		expect([reads, calls]).toEqual([1, 1]);
	});

	it("reports a value whose hook lookup throws and still cleans up the others", async () => {
		const cleaned: string[] = [];
		const container = new ContainerBuilder()
			.registerSingletonFactory("broken", () => {
				const { proxy, revoke } = Proxy.revocable({}, {});
				revoke();
				return proxy;
			})
			.registerSingletonFactory("other", () => ({
				dispose(): void {
					cleaned.push("other");
				},
			}))
			.build({ maxAsyncDisposalConcurrency: 1 });
		container.get("broken");
		container.get("other");

		const error = await container.disposeAsync().then(
			() => undefined,
			(rejection: unknown) => rejection,
		);

		expect(cleaned).toEqual(["other"]);
		expect(error).toMatchObject({
			failures: [expect.objectContaining({ serviceKey: "broken" })],
		});
	});

	it("takes no slot for a value whose hook property holds no function", async () => {
		const events: string[] = [];
		let finish: () => void = () => undefined;
		const container = new ContainerBuilder()
			.registerSingletonFactory("holder", () => ({
				async [Symbol.asyncDispose](): Promise<void> {
					events.push("holder:start");
					await new Promise<void>((resolve) => {
						finish = resolve;
					});
				},
			}))
			.registerSingletonFactory("optional", () => ({ dispose: undefined }))
			.build({ maxAsyncDisposalConcurrency: 1 });
		container.get("holder");
		container.get("optional");

		const error = await container
			.disposeAsync({ signal: AbortSignal.abort(new Error("late")) })
			.then(
				() => undefined,
				(rejection: unknown) => rejection,
			);
		finish();

		expect(error).toMatchObject({
			failures: [expect.objectContaining({ serviceKey: "holder" })],
		});
	});
});
