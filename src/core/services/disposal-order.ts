import type { DisposalSignal } from "../contracts.js";
import { appendTo } from "./append-to.js";
import { createAsyncTaskRunner } from "./async-task-runner.js";
import { findStronglyConnectedComponents } from "./strongly-connected-components.js";

/**
 * A dependency in the disposal graph: a key, which stands for each registration
 * of that key, or the index of one registration.
 */
export type DependencyRef = string | number;

/** The facts of one registration that decide its place in the disposal order. */
export interface DisposalNode {
	getName(): string;
	/** The declared dependency keys. */
	getDependencies(): readonly string[];
	/** The keys that the creation resolved, and the owner of an aliased value. */
	readonly observed: Iterable<DependencyRef>;
	getLifetime(): string;
}

/** One circular or acyclic unit in the disposal graph. */
export interface DisposalGroup {
	/** Registration indices of the services in this group. */
	readonly members: readonly number[];
	readonly dependencyGroups: readonly number[];
	readonly consumerGroupCount: number;
	readonly registrationIndex: number;
}

/** A consumer-first graph whose group indices are local to this plan. */
export interface DisposalPlan {
	readonly groups: readonly DisposalGroup[];
	readonly rootGroups: readonly number[];
	/**
	 * The observed edges that the plan dropped because they closed a cycle, as
	 * `consumerIndex>dependency`; none when it dropped none.
	 */
	readonly dropped?: ReadonlySet<string>;
	/** The result of `createDisposalLayers()`, computed once. */
	layers?: readonly number[];
	/** The result of `createGroupIndex()`, computed once. */
	groupOf?: readonly number[];
}

/** A cleanup that threw or rejected, with the registration index of its service. */
export interface DisposalAttempt<TService> {
	readonly index: number;
	readonly service: TService;
	readonly error: unknown;
}

/** Orders numbers from low to high. */
const ascending = (left: number, right: number): number => left - right;

/** Orders group indices by the registration index of their groups. */
const byRegistration =
	(groups: readonly DisposalGroup[]) =>
	(left: number, right: number): number =>
		groups[left].registrationIndex - groups[right].registrationIndex;

/** The services that one container disposes, by registration index. */
export interface DisposalOwner<TService> {
	/** Returns the owned service at a registration index, if there is one. */
	ownedAt(index: number): TService | undefined;
	/**
	 * False once a cleanup that an abort gave up on may no longer start, for
	 * example in a scope whose root disposed the singletons below it.
	 */
	allowsLateCleanup?(): boolean;
}

/**
 * Returns the consumer-first layer of each registration index. A group is in
 * the layer after its last consumer group, so a dependency is never in the
 * layer of a consumer. All services of a circular group share one layer.
 */
export function createDisposalLayers(plan: DisposalPlan): readonly number[] {
	if (plan.layers) {
		return plan.layers;
	}
	const remainingConsumerGroups = plan.groups.map(
		(group) => group.consumerGroupCount,
	);
	const layers: number[] = [];
	plan.layers = layers;
	let ready = plan.rootGroups;

	for (let layer = 0; ready.length > 0; layer++) {
		const next: number[] = [];
		for (const groupIndex of ready) {
			const group = plan.groups[groupIndex];
			for (const index of group.members) {
				layers[index] = layer;
			}
			for (const dependencyGroup of group.dependencyGroups) {
				if (--remainingConsumerGroups[dependencyGroup] === 0) {
					next.push(dependencyGroup);
				}
			}
		}
		ready = next;
	}

	return layers;
}

/**
 * Creates the sync disposal order of the given registration indices: layer by
 * layer, consumers first. Services in one layer have no ordering constraint
 * between them. The service whose value finished creation last goes first, as
 * a later value can use an earlier one in a way that the graph does not show.
 */
export function createDisposalSequence(
	indices: Iterable<number>,
	layers: readonly number[],
	created: (index: number) => number,
): readonly number[] {
	return [...indices].sort(
		(left, right) =>
			layers[left] - layers[right] || created(right) - created(left),
	);
}

/**
 * Creates the disposal graph over registration indices. `preferred` lookups,
 * as registration index and dependency, come before all other observed edges, so a
 * scope can keep the order of its own lookups.
 */
export function createDisposalPlan(
	registrationOrder: readonly DisposalNode[],
	preferred: readonly (readonly [number, DependencyRef])[] = [],
): DisposalPlan {
	const indicesByKey = new Map<string, number[]>();
	registrationOrder.forEach((node, index) => {
		appendTo(indicesByKey, node.getName(), index);
	});

	const edges: number[][] = registrationOrder.map(() => []);
	const reverseEdges: number[][] = registrationOrder.map(() => []);

	// A key that a registration declares twice adds its edge twice. That
	// changes no component and no group edge.
	const addEdge = (consumerIndex: number, dependencyIndex: number): void => {
		edges[consumerIndex].push(dependencyIndex);
		reverseEdges[dependencyIndex].push(consumerIndex);
	};
	/**
	 * True if `from` reaches `to` along the edges added so far. Both lie in one
	 * component of the graph with every edge, and so does every path between
	 * them, so the search stays inside that component.
	 */
	const reaches = (from: number, to: number): boolean => {
		const seen = new Set([from]);
		const pending = [from];
		for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
			if (node === to) {
				return true;
			}
			for (const next of edges[node]) {
				if (
					!seen.has(next) &&
					componentWithAll[next] === componentWithAll[from]
				) {
					seen.add(next);
					pending.push(next);
				}
			}
		}
		return false;
	};

	// Declared edges come first. An observed edge that would close a cycle is
	// dropped, so a lookup cannot undo a declared order or merge two groups.
	// The observed edges of created values come before those of transient
	// registrations, so a transient lookup cannot displace them.
	registrationOrder.forEach((node, consumerIndex) => {
		for (const dependencyKey of node.getDependencies()) {
			for (const dependencyIndex of indicesByKey.get(dependencyKey) ?? []) {
				addEdge(consumerIndex, dependencyIndex);
			}
		}
	});
	const observedEdges: [number, number, DependencyRef][] = [];
	const observe = (consumerIndex: number, dependency: DependencyRef): void => {
		for (const dependencyIndex of typeof dependency === "number"
			? [dependency]
			: (indicesByKey.get(dependency) ?? [])) {
			// A declared key is already an edge; only a new edge can close a cycle.
			if (!edges[consumerIndex].includes(dependencyIndex)) {
				observedEdges.push([consumerIndex, dependencyIndex, dependency]);
			}
		}
	};
	for (const [consumerIndex, dependency] of preferred) {
		observe(consumerIndex, dependency);
	}
	for (const transient of [false, true]) {
		registrationOrder.forEach((node, consumerIndex) => {
			if ((node.getLifetime() === "transient") === transient) {
				for (const dependency of node.observed) {
					observe(consumerIndex, dependency);
				}
			}
		});
	}
	// An edge between two components of the graph with every edge lies on no
	// cycle, so it closes none in a part of that graph either. Only an edge
	// inside a component needs the search.
	const allEdges = edges.map((dependencies) => [...dependencies]);
	const allReverseEdges = reverseEdges.map((consumers) => [...consumers]);
	for (const [consumerIndex, dependencyIndex] of observedEdges) {
		allEdges[consumerIndex].push(dependencyIndex);
		allReverseEdges[dependencyIndex].push(consumerIndex);
	}
	const componentWithAll = new Array<number>(registrationOrder.length);
	findStronglyConnectedComponents(allEdges, allReverseEdges).forEach(
		(component, componentIndex) => {
			for (const node of component) {
				componentWithAll[node] = componentIndex;
			}
		},
	);
	let dropped: Set<string> | undefined;
	for (const [consumerIndex, dependencyIndex, dependency] of observedEdges) {
		if (
			componentWithAll[consumerIndex] !== componentWithAll[dependencyIndex] ||
			!reaches(dependencyIndex, consumerIndex)
		) {
			addEdge(consumerIndex, dependencyIndex);
		} else {
			dropped ??= new Set();
			dropped.add(`${consumerIndex}>${dependency}`);
		}
	}

	const components = findStronglyConnectedComponents(edges, reverseEdges);
	const componentByNode = new Array<number>(registrationOrder.length);
	components.forEach((component, componentIndex) => {
		component.sort(ascending);
		for (const node of component) {
			componentByNode[node] = componentIndex;
		}
	});

	const componentEdges = components.map(() => new Set<number>());
	const indegrees = components.map(() => 0);

	edges.forEach((dependencies, consumerIndex) => {
		const consumerComponent = componentByNode[consumerIndex];
		for (const dependencyIndex of dependencies) {
			const dependencyComponent = componentByNode[dependencyIndex];
			if (
				consumerComponent !== dependencyComponent &&
				!componentEdges[consumerComponent].has(dependencyComponent)
			) {
				componentEdges[consumerComponent].add(dependencyComponent);
				indegrees[dependencyComponent]++;
			}
		}
	});

	const componentOrder = components.map((component) => component[0]);
	const groups = components.map((component, componentIndex) => ({
		members: component,
		dependencyGroups: [...componentEdges[componentIndex]].sort(
			(left, right) => componentOrder[left] - componentOrder[right],
		),
		consumerGroupCount: indegrees[componentIndex],
		registrationIndex: componentOrder[componentIndex],
	}));
	const rootGroups = groups
		.map((_, index) => index)
		.filter((index) => groups[index].consumerGroupCount === 0)
		.sort(byRegistration(groups));

	return { groups, rootGroups, dropped };
}

/** Maps each registration index to the index of its group in the plan. */
export function createGroupIndex(plan: DisposalPlan): readonly number[] {
	if (plan.groupOf) {
		return plan.groupOf;
	}
	const groupOf: number[] = [];
	plan.groupOf = groupOf;
	plan.groups.forEach((group, groupIndex) => {
		for (const index of group.members) {
			groupOf[index] = groupIndex;
		}
	});
	return groupOf;
}

/**
 * Reduces a plan to the groups that hold one of the given registrations. A
 * group of the reduced plan depends on each selected group that the full plan
 * reaches from it through unselected groups only, so an edge through a
 * registration that is not selected still orders the selected ones. The work
 * grows with the part of the graph that the selected groups reach, not with
 * the whole plan.
 */
export function createDisposalSubplan(
	plan: DisposalPlan,
	groupOf: readonly number[],
	selected: Iterable<number>,
): DisposalPlan {
	const membersByGroup = new Map<number, number[]>();
	for (const index of [...selected].sort(ascending)) {
		appendTo(membersByGroup, groupOf[index], index);
	}

	const selectedGroups = [...membersByGroup.keys()].sort(
		byRegistration(plan.groups),
	);
	const localIndexOf = new Map(
		selectedGroups.map((groupIndex, localIndex) => [groupIndex, localIndex]),
	);
	const consumerGroupCounts = selectedGroups.map(() => 0);

	// The set grows while the loop runs, until it holds each reachable group.
	const visited = new Set(selectedGroups);
	for (const groupIndex of visited) {
		for (const group of plan.groups[groupIndex].dependencyGroups) {
			visited.add(group);
		}
	}
	// The selected groups that each visited group reaches first. A plan lists a
	// group before its dependencies, so the reverse order computes each once.
	const reachedFrom: Set<number>[] = [];
	for (const groupIndex of [...visited].sort(ascending).reverse()) {
		const reached = new Set<number>();
		for (const group of plan.groups[groupIndex].dependencyGroups) {
			const localIndex = localIndexOf.get(group);
			if (localIndex !== undefined) {
				reached.add(localIndex);
			} else {
				for (const inner of reachedFrom[group]) {
					reached.add(inner);
				}
			}
		}
		reachedFrom[groupIndex] = reached;
	}
	const dependencyGroups = selectedGroups.map((groupIndex) => {
		const reached = [...reachedFrom[groupIndex]];
		for (const localIndex of reached) {
			consumerGroupCounts[localIndex]++;
		}
		return reached.sort(ascending);
	});

	const groups = selectedGroups.map((groupIndex, localIndex) => ({
		members: membersByGroup.get(groupIndex) ?? [],
		dependencyGroups: dependencyGroups[localIndex],
		consumerGroupCount: consumerGroupCounts[localIndex],
		registrationIndex: plan.groups[groupIndex].registrationIndex,
	}));
	const rootGroups = groups
		.map((_, localIndex) => localIndex)
		.filter((localIndex) => groups[localIndex].consumerGroupCount === 0);

	return { groups, rootGroups };
}

/**
 * Disposes the owned services in sequence order. A failure does not stop
 * later cleanup. The failures keep sequence order.
 */
export function disposeInSequence<TService extends { dispose(): void }>(
	sequence: readonly number[],
	owner: DisposalOwner<TService>,
): readonly DisposalAttempt<TService>[] {
	const failures: DisposalAttempt<TService>[] = [];
	for (const index of sequence) {
		const service = owner.ownedAt(index);
		if (service === undefined) {
			continue;
		}
		try {
			service.dispose();
		} catch (error) {
			failures.push({ index, service, error });
		}
	}
	return failures;
}

/**
 * The owners whose cleanup hook starts right now, the innermost last. A hook
 * starts synchronously until its first `await`, so the list holds an owner
 * only while one of its hooks runs that synchronous part.
 */
const startingCleanups: (CleanupContext | undefined)[] = [];

/** The owner of a cleanup, and whether the owner still allows its hook. */
interface CleanupContext {
	readonly owner: unknown;
	mayStart(): boolean;
}

/**
 * Returns true while a cleanup hook of `owner` runs the synchronous part of
 * its start. A `disposeAsync()` call from there must not wait for the running
 * cleanup, because that cleanup waits for the hook.
 *
 * @internal
 */
export function isStartingCleanup(owner: unknown): boolean {
	return startingCleanups.some((context) => context?.owner === owner);
}

/** Runs the synchronous start of a cleanup hook. @internal */
export type CleanupStart = <T>(start: () => T) => T;

/** Runs `start` while the owner of `context` counts as starting a cleanup. */
function startCleanupOf<T>(
	context: CleanupContext | undefined,
	start: () => T,
): T {
	startingCleanups.push(context);
	try {
		return start();
	} finally {
		startingCleanups.pop();
	}
}

/**
 * Returns a function that runs a later hook start for the owner whose cleanup
 * starts right now. A lifecycle calls it at the synchronous start of its
 * cleanup. Some hooks start later: the hook of a Promise value after the
 * value settles, and the hook of a value that a factory returned after the
 * close. The returned function marks the owner again for the synchronous part
 * of such a hook. A `disposeAsync()` call from there then returns at once, as
 * it does for the hook of a plain value. A hook that the owner no longer allows
 * does not start: the lifecycle still waits for its Promise and reports a
 * rejection.
 *
 * Only the owner of the lifecycle counts. An outer owner of a nested disposal
 * does not: Kizuna cannot tell whether its hook waits for this disposal, and
 * a call that returned at once would report an unfinished cleanup as done.
 *
 * @internal
 */
export function captureCleanupStart(): CleanupStart {
	const context = startingCleanups[startingCleanups.length - 1];
	return <T>(start: () => T) =>
		context?.mayStart() === false
			? (undefined as T)
			: startCleanupOf(context, start);
}

/**
 * Disposes the owned services along the plan. Root groups start in parallel.
 * A group starts after all of its consumer groups settle. A group without
 * owned services settles at once, so it passes the order on without waiting.
 * At most `maxConcurrency` cleanups run at once; the others wait in the order
 * in which their groups became ready. A rejection does not stop other
 * cleanup. The failures follow registration order.
 *
 * With `signal`, a group below a consumer cleanup that the disposal stopped
 * waiting for does not start with the disposal. Its services with cleanup
 * work are failures with `signal.reason`. The group starts later, in the
 * background, once that consumer cleanup settled; its failures go to
 * `reportLateFailure`.
 */
export async function disposeByPlan<
	TService extends { disposeAsync(): Promise<void>; needsCleanup(): boolean },
>(
	plan: DisposalPlan,
	owner: DisposalOwner<TService>,
	maxConcurrency: number,
	signal: DisposalSignal | undefined,
	reportLateFailure: (service: TService, error: unknown) => void,
): Promise<readonly DisposalAttempt<TService>[]> {
	if (plan.groups.length === 0) {
		return [];
	}

	const failures: DisposalAttempt<TService>[] = [];
	const runCleanup = createAsyncTaskRunner(maxConcurrency);
	const abort = signal && watchAbort(signal);
	const remainingConsumerGroups = plan.groups.map(
		(group) => group.consumerGroupCount,
	);
	const ready = [...plan.rootGroups];
	let nextReady = 0;
	let settledGroups = 0;
	/**
	 * For a group that must not start with the disposal, the consumer cleanups
	 * that it waits for: the disposal stopped waiting for them, so they may
	 * still use its services.
	 */
	const after: (Promise<unknown>[] | undefined)[] = [];
	/** What the dependency groups of a group wait for before they start late. */
	const blockers: (Promise<unknown>[] | undefined)[] = [];

	const settle = (groupIndex: number): void => {
		settledGroups++;
		const blocking = blockers[groupIndex];
		for (const dependencyGroup of plan.groups[groupIndex].dependencyGroups) {
			if (blocking) {
				after[dependencyGroup] = [
					...(after[dependencyGroup] ?? []),
					...blocking,
				];
			}
			remainingConsumerGroups[dependencyGroup]--;
			if (remainingConsumerGroups[dependencyGroup] === 0) {
				ready.push(dependencyGroup);
			}
		}
	};

	await new Promise<void>((resolve) => {
		// A loop instead of recursion: a long chain of groups without owned
		// services settles in one pass without growing the call stack.
		const startReadyGroups = (): void => {
			while (nextReady < ready.length) {
				const groupIndex = ready[nextReady++];
				const tasks: Promise<void>[] = [];
				const waits = after[groupIndex];
				const late: Promise<void>[] = [];
				for (const index of plan.groups[groupIndex].members) {
					const service = owner.ownedAt(index);
					if (service === undefined) {
						continue;
					}
					// The cleanup keeps its slot until it settles, also after an abort.
					// A cleanup that still waits for a slot when the wait for it ends
					// starts later, when a slot frees, unless the owner no longer
					// allows it. A service without cleanup work needs no slot: its
					// cleanup only closes the lifecycle and settles at once.
					let isLate = waits !== undefined;
					const context: CleanupContext = {
						owner,
						mayStart: () => !isLate || owner.allowsLateCleanup?.() !== false,
					};
					const start = async (): Promise<void> =>
						startCleanupOf(context, () => service.disposeAsync());
					const run = (): Promise<void> =>
						service.needsCleanup() ? runCleanup(start) : start();
					const fail = (error: unknown): void => {
						failures.push({ index, service, error });
					};
					const failLate = (error: unknown): void =>
						reportLateFailure(service, error);
					if (waits) {
						if (service.needsCleanup()) {
							fail(signal?.reason);
						}
						late.push(Promise.all(waits).then(run).catch(failLate));
					} else {
						tasks.push(
							waitForCleanup(
								run(),
								abort?.aborted,
								fail,
								failLate,
								(running) => {
									isLate = true;
									blockers[groupIndex] = [
										...(blockers[groupIndex] ?? []),
										running,
									];
								},
							),
						);
					}
				}
				if (waits) {
					// The dependencies of a group that starts late wait for it.
					blockers[groupIndex] = [Promise.all(waits.concat(late))];
				}
				if (tasks.length === 0) {
					settle(groupIndex);
					continue;
				}
				void Promise.all(tasks).then(() => {
					settle(groupIndex);
					startReadyGroups();
				});
			}
			if (settledGroups === plan.groups.length) {
				resolve();
			}
		};

		startReadyGroups();
	}).finally(() => abort?.stop());

	return failures.sort((left, right) => left.index - right.index);
}

/**
 * Waits for one cleanup and records its failure. After an abort, it waits one
 * more task, so a cleanup that has nothing left to do still settles. A cleanup
 * that is still running then fails with `signal.reason`, `giveUp` runs, and its
 * later failure goes to `reportLateFailure`, not to the result.
 */
async function waitForCleanup(
	cleanup: Promise<void>,
	aborted: Promise<never> | undefined,
	recordFailure: (error: unknown) => void,
	reportLateFailure: (error: unknown) => void,
	giveUp: (running: Promise<unknown>) => void,
): Promise<void> {
	let settled = false;
	const watched = cleanup.finally(() => {
		settled = true;
	});
	try {
		await (aborted
			? Promise.race([
					watched,
					// A timer only for a cleanup that still runs at the abort.
					aborted.catch(
						(reason: unknown) =>
							new Promise<never>((_, reject) => {
								if (!settled) {
									setTimeout(() => reject(reason), 0);
								}
							}),
					),
				])
			: watched);
	} catch (error) {
		recordFailure(error);
		if (!settled) {
			giveUp(watched.catch(reportLateFailure));
		}
	}
}

/**
 * Watches `signal` with one listener for a whole disposal. `aborted` rejects
 * with `signal.reason` when the signal aborts; `stop()` removes the listener.
 *
 * @internal
 */
export function watchAbort(signal: DisposalSignal): {
	aborted: Promise<never>;
	stop(): void;
} {
	let reject!: (reason: unknown) => void;
	const aborted = new Promise<never>((_, rejectAborted) => {
		reject = rejectAborted;
	});
	const abort = (): void => reject(signal.reason);
	aborted.catch(() => undefined);
	if (signal.aborted) {
		abort();
	} else {
		signal.addEventListener("abort", abort, { once: true });
	}
	return {
		aborted,
		stop: () => signal.removeEventListener("abort", abort),
	};
}
