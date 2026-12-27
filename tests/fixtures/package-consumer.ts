import * as Kizuna from "@shirudo/kizuna";

class Logger {}

const container = new Kizuna.ContainerBuilder()
	.registerSingleton("Logger", Logger)
	.build();

const borrower = new Kizuna.ContainerBuilder()
	.borrowSingletonFrom(container, "Logger")
	.build();

container.get("Logger");
container.get(Kizuna.ServiceContainerToken);
// The deprecated alias still resolves the container.
container.get(Kizuna.ServiceContainerToken);
borrower.get("Logger");

const pathSegment: Kizuna.ValidationPathSegment = { serviceKey: "Logger" };
void pathSegment;

const readMissingDependency = (
	issue: Kizuna.ValidationIssue,
): string | undefined =>
	issue.code === "MISSING_DEPENDENCY" ? issue.dependencyKey : undefined;
void readMissingDependency;

// An option can be undefined, also with `exactOptionalPropertyTypes`: a project
// often passes an optional setting on.
export const withOptionalSettings = async (settings: {
	level?: Kizuna.DiagnosticLevel;
	limit?: number;
	signal?: Kizuna.DisposalSignal;
}) => {
	const root = new Kizuna.ContainerBuilder().build({
		validation: undefined,
		rootScopedServices: undefined,
		maxAsyncDisposalConcurrency: settings.limit,
		diagnostics: {
			listener: () => undefined,
			level: settings.level,
			onListenerError: undefined,
		},
	});
	root.startScope({ values: undefined });
	await root.disposeAsync({ signal: settings.signal });
	return new Kizuna.ContainerBuilder().build({ diagnostics: undefined });
};

// A project that emits declarations must be able to name each inferred type.
export const failedLifetimes = (error: Kizuna.DisposalError) =>
	error.failures.map((failure) => failure.lifetime);
export const createdLifetime = (event: Kizuna.ServiceCreatedEvent) =>
	event.lifetime;
export const disposalMode = (event: Kizuna.ContainerDisposedEvent) =>
	event.mode;
export const missingDependencies = (
	issues: readonly Kizuna.ValidationIssue[],
) => issues.flatMap((i) => (i.code === "MISSING_DEPENDENCY" ? [i] : []));

borrower.dispose();
container.dispose();

// @ts-expect-error The concrete container class is not public API.
Kizuna.Container;
// @ts-expect-error The former internal class name is not public API either.
Kizuna.ServiceProvider;
// @ts-expect-error Lifecycle implementations are not public API.
Kizuna.SingletonLifecycle;
// @ts-expect-error Legacy service key contracts are not public API.
type LegacyKey = Kizuna.ServiceKey<Logger>;

void (null as unknown as LegacyKey);
