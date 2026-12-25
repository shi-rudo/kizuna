import { appendTo } from "../core/services/append-to.js";
import { findStronglyConnectedComponents } from "../core/services/strongly-connected-components.js";
import type { RegistrationSnapshot } from "./registration-snapshots.js";
import {
	type CaptiveDependencyIssue,
	createValidationIssue,
	type ValidationIssue,
} from "./validation.js";

interface RegistrationNode extends RegistrationSnapshot {
	readonly id: number;
}

interface RegistrationGraph {
	readonly nodes: readonly RegistrationNode[];
	readonly nodesByKey: ReadonlyMap<string, readonly RegistrationNode[]>;
	readonly edges: readonly (readonly number[])[];
	readonly reverseEdges: readonly (readonly number[])[];
}

const buildRegistrationGraph = (
	snapshots: readonly RegistrationSnapshot[],
): RegistrationGraph => {
	const nodes: RegistrationNode[] = [];
	const nodesByKey = new Map<string, RegistrationNode[]>();

	const addNode = (snapshot: RegistrationSnapshot): void => {
		const node: RegistrationNode = {
			id: nodes.length,
			...snapshot,
		};
		nodes.push(node);
		appendTo(nodesByKey, node.key, node);
	};

	for (const snapshot of snapshots) {
		addNode(snapshot);
	}

	const edges: number[][] = nodes.map(() => []);
	const reverseEdges: number[][] = nodes.map(() => []);
	for (const node of nodes) {
		const targetIds = new Set<number>();
		for (const dependencyKey of node.dependencies) {
			for (const target of nodesByKey.get(dependencyKey) ?? []) {
				if (targetIds.has(target.id)) {
					continue;
				}
				targetIds.add(target.id);
				edges[node.id].push(target.id);
				reverseEdges[target.id].push(node.id);
			}
		}
	}

	return { edges, nodes, nodesByKey, reverseEdges };
};

const nodeLabel = (node: RegistrationNode): string =>
	node.registrationIndex === undefined
		? `Service '${node.key}'`
		: `Multi-service '${node.key}' registration ${node.registrationIndex}`;

/** The registration index of a multi-registration; a single one has none. */
const indexOf = ({
	registrationIndex,
}: RegistrationNode): { readonly registrationIndex?: number } =>
	registrationIndex === undefined ? {} : { registrationIndex };

const issueLocation = (
	node: RegistrationNode,
): Pick<ValidationIssue, "registrationIndex" | "serviceKey"> => ({
	...indexOf(node),
	serviceKey: node.key,
});

const pathSegment = (node: RegistrationNode) => ({
	serviceKey: node.key,
	...indexOf(node),
});

const dependencyLocation = (
	node: RegistrationNode,
): Pick<
	CaptiveDependencyIssue,
	"dependencyKey" | "dependencyRegistrationIndex"
> => ({
	dependencyKey: node.key,
	...(node.registrationIndex === undefined
		? {}
		: { dependencyRegistrationIndex: node.registrationIndex }),
});

const validateNodes = (graph: RegistrationGraph): ValidationIssue[] => {
	const issues: ValidationIssue[] = [];

	for (const node of graph.nodes) {
		if (node.disposed) {
			issues.push(
				createValidationIssue({
					code: "DISPOSED_REGISTRATION",
					message: `${nodeLabel(node)} has been disposed`,
					pathSegments: [pathSegment(node)],
					...issueLocation(node),
				}),
			);
			continue;
		}

		for (const dependencyKey of node.dependencies) {
			if (!graph.nodesByKey.has(dependencyKey)) {
				issues.push(
					createValidationIssue({
						code: "MISSING_DEPENDENCY",
						dependencyKey,
						message: `${nodeLabel(node)} depends on unregistered service '${dependencyKey}'`,
						pathSegments: [pathSegment(node), { serviceKey: dependencyKey }],
						...issueLocation(node),
					}),
				);
			}
		}
	}

	return issues;
};

const findNodesThatReachScoped = (graph: RegistrationGraph): Uint8Array => {
	const canReachScoped = new Uint8Array(graph.nodes.length);
	const reachableStack: number[] = [];

	for (const node of graph.nodes) {
		if (node.lifetime === "scoped") {
			canReachScoped[node.id] = 1;
			reachableStack.push(node.id);
		}
	}

	while (reachableStack.length > 0) {
		const nodeId = reachableStack.pop() as number;
		for (const consumerId of graph.reverseEdges[nodeId]) {
			if (canReachScoped[consumerId] === 0) {
				canReachScoped[consumerId] = 1;
				reachableStack.push(consumerId);
			}
		}
	}
	return canReachScoped;
};

/**
 * Reports each scoped service that a singleton reaches, with one path to it.
 * All singletons share the two arrays, so a search allocates nothing for each
 * node of the graph.
 */
const detectCaptiveDependencies = (
	graph: RegistrationGraph,
): ValidationIssue[] => {
	const { nodes, edges } = graph;
	const canReachScoped = findNodesThatReachScoped(graph);
	const predecessors = new Int32Array(nodes.length);
	/** The singleton whose search visited the node last, as its id + 1. */
	const visitedBy = new Uint32Array(nodes.length);
	return nodes.flatMap((root) => {
		if (root.lifetime !== "singleton") {
			return [];
		}
		const issues: ValidationIssue[] = [];
		visitedBy[root.id] = root.id + 1;
		const stack = [root.id];
		while (stack.length > 0) {
			const nodeId = stack.pop() as number;
			const node = nodes[nodeId];
			if (node.lifetime !== "scoped") {
				const targets = edges[nodeId];
				for (let index = targets.length - 1; index >= 0; index--) {
					const targetId = targets[index];
					if (visitedBy[targetId] !== root.id + 1 && canReachScoped[targetId]) {
						visitedBy[targetId] = root.id + 1;
						predecessors[targetId] = nodeId;
						stack.push(targetId);
					}
				}
				continue;
			}

			const path = [node];
			while (path[0] !== root) {
				path.unshift(nodes[predecessors[path[0].id]]);
			}
			issues.push(
				createValidationIssue({
					code: "CAPTIVE_DEPENDENCY",
					...dependencyLocation(node),
					message:
						`${nodeLabel(root)} is a singleton but depends on scoped service '${node.key}' ` +
						`(captive dependency) via ${path.map(({ key }) => key).join(" -> ")}: ` +
						`the scoped instance would be captured beyond its scope's lifetime`,
					pathSegments: path.map(pathSegment),
					...issueLocation(root),
				}),
			);
		}
		return issues;
	});
};

const isCyclicComponent = (
	graph: RegistrationGraph,
	component: readonly number[],
): boolean => {
	if (component.length > 1) {
		return true;
	}
	const onlyNodeId = component[0];
	return graph.edges[onlyNodeId].includes(onlyNodeId);
};

const traceCyclePath = (
	graph: RegistrationGraph,
	component: readonly number[],
	visited: Uint8Array,
): readonly number[] => {
	const rootId = component[0];
	const memberIds = new Set(component);
	visited[rootId] = 1;
	const stack: Array<{ nodeId: number; nextEdge: number }> = [
		{ nodeId: rootId, nextEdge: 0 },
	];

	// The component is cyclic, so a path back to its lowest node exists.
	for (;;) {
		const frame = stack[stack.length - 1];
		const targets = graph.edges[frame.nodeId];
		if (frame.nextEdge >= targets.length) {
			stack.pop();
			continue;
		}

		const targetId = targets[frame.nextEdge];
		frame.nextEdge++;
		if (!memberIds.has(targetId)) {
			continue;
		}
		if (targetId === rootId) {
			return [...stack.map(({ nodeId }) => nodeId), rootId];
		}
		if (visited[targetId] === 1) {
			continue;
		}
		visited[targetId] = 1;
		stack.push({ nodeId: targetId, nextEdge: 0 });
	}
};

const detectCircularDependencies = (
	graph: RegistrationGraph,
): ValidationIssue[] => {
	const cyclicComponents = findStronglyConnectedComponents(
		graph.edges,
		graph.reverseEdges,
	)
		.filter((component) => isCyclicComponent(graph, component))
		// The lowest id of a component names its cycle and starts the path.
		.map((component) => component.sort((left, right) => left - right))
		.sort((left, right) => left[0] - right[0]);
	const visited = new Uint8Array(graph.nodes.length);

	return cyclicComponents.map((component) => {
		const cycle = traceCyclePath(graph, component, visited).map(
			(nodeId) => graph.nodes[nodeId],
		);
		const [root] = cycle;
		return createValidationIssue({
			code: "CIRCULAR_DEPENDENCY",
			...dependencyLocation(root),
			message: `Circular dependency detected: ${cycle.map(({ key }) => key).join(" -> ")}`,
			pathSegments: cycle.map(pathSegment),
			...issueLocation(root),
		});
	});
};

/** Validates every registration snapshot as one explicit graph node. */
export const validateRegistrationGraph = (
	snapshots: readonly RegistrationSnapshot[],
): readonly ValidationIssue[] => {
	const graph = buildRegistrationGraph(snapshots);
	return Object.freeze([
		...validateNodes(graph),
		...detectCaptiveDependencies(graph),
		...detectCircularDependencies(graph),
	]);
};
