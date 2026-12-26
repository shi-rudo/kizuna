/** One key in a validation path, with an index for a multi-registration node. */
export interface ValidationPathSegment {
	readonly serviceKey: string;
	readonly registrationIndex?: number;
}

interface ValidationIssueBase {
	readonly message: string;
	readonly serviceKey: string;
	readonly path: readonly string[];
	readonly pathSegments: readonly ValidationPathSegment[];
	readonly registrationIndex?: number;
}

/** A registration has a key that is not valid. */
export interface InvalidServiceKeyIssue extends ValidationIssueBase {
	readonly code: "INVALID_SERVICE_KEY";
	readonly dependencyKey?: never;
	readonly dependencyRegistrationIndex?: never;
}

/** A registration is already disposed. */
export interface DisposedRegistrationIssue extends ValidationIssueBase {
	readonly code: "DISPOSED_REGISTRATION";
	readonly dependencyKey?: never;
	readonly dependencyRegistrationIndex?: never;
}

/** A registration declares a dependency key that has no registration. */
export interface MissingDependencyIssue extends ValidationIssueBase {
	readonly code: "MISSING_DEPENDENCY";
	readonly dependencyKey: string;
	readonly dependencyRegistrationIndex?: never;
}

/** A singleton reaches a scoped service through its declared dependencies. */
export interface CaptiveDependencyIssue extends ValidationIssueBase {
	readonly code: "CAPTIVE_DEPENDENCY";
	readonly dependencyKey: string;
	readonly dependencyRegistrationIndex?: number;
}

/** Declared dependencies form a cycle. */
export interface CircularDependencyIssue extends ValidationIssueBase {
	readonly code: "CIRCULAR_DEPENDENCY";
	readonly dependencyKey: string;
	readonly dependencyRegistrationIndex?: number;
}

/** One machine-readable problem in the registered dependency graph. */
export type ValidationIssue =
	| InvalidServiceKeyIssue
	| DisposedRegistrationIssue
	| MissingDependencyIssue
	| CaptiveDependencyIssue
	| CircularDependencyIssue;

/** Stable codes for container graph validation issues. */
export type ValidationIssueCode = ValidationIssue["code"];

type WithoutPath<T> = T extends unknown ? Omit<T, "path"> : never;
type ValidationIssueInput = WithoutPath<ValidationIssue>;

const toImmutableValidationIssue = (
	issue: ValidationIssueInput | ValidationIssue,
): ValidationIssue => {
	const pathSegments = Object.freeze(
		issue.pathSegments.map((segment) => Object.freeze({ ...segment })),
	);
	return Object.freeze({
		...issue,
		path: Object.freeze(pathSegments.map((segment) => segment.serviceKey)),
		pathSegments,
	}) as ValidationIssue;
};

/** Creates one immutable validation issue from structured path data. */
export const createValidationIssue = (
	issue: ValidationIssueInput,
): ValidationIssue => toImmutableValidationIssue(issue);

/** Thrown when a builder contains an invalid dependency graph. */
export class ContainerValidationError extends Error {
	readonly code = "CONTAINER_VALIDATION_FAILED" as const;
	readonly issues: readonly ValidationIssue[];

	constructor(issues: readonly ValidationIssue[]) {
		const immutableIssues = Object.freeze(
			issues.map((issue) => toImmutableValidationIssue(issue)),
		);
		const summary = immutableIssues
			.map((issue) => `- [${issue.code}] ${issue.message}`)
			.join("\n");

		super(
			`Container validation failed with ${immutableIssues.length} issue(s)` +
				(summary ? `:\n${summary}` : ""),
		);
		this.name = "ContainerValidationError";
		this.issues = immutableIssues;
	}
}
