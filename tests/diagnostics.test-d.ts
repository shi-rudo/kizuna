import {
	ContainerBuilder,
	type DiagnosticEvent,
	type DiagnosticLevel,
	type DiagnosticsOptions,
	type DisposalMode,
	type DisposalOperation,
	type DisposeAsyncOptions,
	type ServiceLifetime,
} from "../src";

interface AppLogger {
	error(fields: object, message: string): void;
	warn(fields: object, message: string): void;
	debug(fields: object, message: string): void;
}

declare const logger: AppLogger;

// A listener error goes to the error handler with the event that failed.
new ContainerBuilder().build({
	diagnostics: {
		listener: (event) => logger[event.level](event, event.message),
		onListenerError: (error, event) => {
			const failure: unknown = error;
			const code: DiagnosticEvent["code"] = event.code;
			void [failure, code];
		},
	},
});

new ContainerBuilder().build({
	diagnostics: {
		listener: () => undefined,
		// @ts-expect-error The error handler is a function.
		onListenerError: "log",
	},
});

// Logging every event needs no code: the level names the logger method.
new ContainerBuilder().build({
	diagnostics: {
		level: "debug",
		listener: (event) => logger[event.level](event, event.message),
	},
});

const listener = (event: DiagnosticEvent): void => {
	if (event.code === "UNAWAITED_CLEANUP_FAILED") {
		const serviceKey: string = event.serviceKey;
		const operation: DisposalOperation = event.operation;
		const error: unknown = event.error;
		void [serviceKey, operation, error];
	}
	if (event.code === "SERVICE_CREATED") {
		const path: readonly string[] = event.path;
		// @ts-expect-error The resolution path is immutable.
		event.path.push("other");
		void path;
	}
	if (event.code === "DISPOSABLE_TRANSIENT") {
		const serviceKey: string = event.serviceKey;
		const container: "root" | "scope" = event.container;
		const path: readonly string[] = event.path;
		void [serviceKey, container, path];
	}
	if (event.code === "UNDECLARED_DEPENDENCY") {
		const serviceKey: string = event.serviceKey;
		const lifetime: ServiceLifetime = event.lifetime;
		const dependencyKey: string = event.dependencyKey;
		void [serviceKey, lifetime, dependencyKey];
	}
	if (event.code === "CONTAINER_DISPOSED") {
		const container: "root" | "scope" = event.container;
		const mode: DisposalMode = event.mode;
		const failureCount: number = event.failureCount;
		void [container, mode, failureCount];
	}
	// @ts-expect-error Only some events have a service key.
	void event.serviceKey;
	// @ts-expect-error Events are immutable.
	event.message = "changed";
};

const options: DiagnosticsOptions = { listener };
new ContainerBuilder().build({ diagnostics: options });

const level: DiagnosticLevel = "error";
new ContainerBuilder().build({ diagnostics: { listener, level } });
new ContainerBuilder().build({ diagnostics: { listener, level: "warn" } });

// @ts-expect-error The level must be error, warn, or debug.
new ContainerBuilder().build({ diagnostics: { listener, level: "info" } });

// @ts-expect-error A diagnostics option needs a listener.
new ContainerBuilder().build({ diagnostics: { level: "debug" } });

// disposeAsync() takes an optional abort signal.
declare const disposable: {
	disposeAsync(options?: DisposeAsyncOptions): Promise<void>;
};
void new ContainerBuilder().build().disposeAsync({
	signal: AbortSignal.timeout(1000),
});
void new ContainerBuilder().build().startScope().disposeAsync({});
// @ts-expect-error The signal is an AbortSignal.
void new ContainerBuilder().build().disposeAsync({ signal: 1000 });
void disposable;
