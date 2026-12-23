import { ContainerBuilder, interfaceToken } from "../../src";

/**
 * A realistic application graph with about 80 registrations. Every
 * registration declares its dependencies, in all registration forms:
 * constructors, interface tokens, injected factories, locator factories with
 * dependency keys, multi-registrations, all three lifetimes, and singletons
 * borrowed from a platform container.
 *
 * Each value is a `Resource`. It records the values that it received and the
 * start and end of its cleanup, so a test can check the cleanup order against
 * the dependencies that each value really received.
 */

/** Selects synchronous cleanup hooks, or hooks that return a Promise. */
export type CleanupMode = "sync" | "async";

/** Records every created resource and every cleanup. */
export class Probe {
	readonly created: Resource[] = [];
	/** The most async cleanups that ran at the same time. */
	maxRunning = 0;
	private running = 0;
	private sequence = 0;

	constructor(readonly mode: CleanupMode) {}

	register(resource: Resource): void {
		this.created.push(resource);
	}

	next(): number {
		return ++this.sequence;
	}

	cleanupStarted(): void {
		this.running++;
		this.maxRunning = Math.max(this.maxRunning, this.running);
	}

	cleanupEnded(): void {
		this.running--;
	}
}

export class Resource<N extends string = string> {
	readonly starts: number[] = [];
	readonly ends: number[] = [];
	readonly deps: Resource[] = [];

	constructor(
		readonly name: N,
		deps: readonly unknown[],
		private readonly probe: Probe,
	) {
		this.receive(...deps);
		probe.register(this);
	}

	/** Records received values. A group arrives as an array. */
	receive(...deps: readonly unknown[]): void {
		for (const dep of deps.flat()) {
			if (dep instanceof Resource) {
				this.deps.push(dep);
			}
		}
	}

	dispose(): void | Promise<void> {
		this.starts.push(this.probe.next());
		if (this.probe.mode === "sync") {
			this.ends.push(this.probe.next());
			return;
		}
		// A few milliseconds, so independent cleanups overlap.
		const delay = this.name === "maintenanceJob" ? 10 : this.name.length % 3;
		this.probe.cleanupStarted();
		return new Promise<void>((resolve) => {
			setTimeout(() => {
				this.ends.push(this.probe.next());
				this.probe.cleanupEnded();
				resolve();
			}, delay);
		});
	}
}

export interface ForTracing {
	span(name: string): void;
}

export interface ForAuthorization {
	allows(action: string): boolean;
}

export const Tracing = interfaceToken<ForTracing>()("tracing");
export const Authorization =
	interfaceToken<ForAuthorization>()("authorization");

class Tracer extends Resource<"tracing"> implements ForTracing {
	constructor(probe: Probe, logger: Resource<"logger">) {
		super("tracing", [logger], probe);
	}

	span(): void {}
}

class RequestAuthorization
	extends Resource<"authorization">
	implements ForAuthorization
{
	constructor(probe: Probe, currentUser: Resource<"currentUser">) {
		super("authorization", [currentUser], probe);
	}

	allows(): boolean {
		return true;
	}
}

class FeatureFlags extends Resource<"featureFlags"> {
	constructor(probe: Probe, config: Resource<"appConfig">) {
		super("featureFlags", [config], probe);
	}
}

class PoolHealthCheck extends Resource<"healthChecks"> {
	constructor(probe: Probe, pool: Resource<"pool">) {
		super("healthChecks", [pool], probe);
	}
}

class CacheHealthCheck extends Resource<"healthChecks"> {
	constructor(probe: Probe, cache: Resource<"cache">) {
		super("healthChecks", [cache], probe);
	}
}

class MailerHealthCheck extends Resource<"healthChecks"> {
	constructor(probe: Probe, mailer: Resource<"mailer">) {
		super("healthChecks", [mailer], probe);
	}
}

class RequestContext extends Resource<"requestContext"> {
	constructor(probe: Probe, clock: Resource<"clock">) {
		super("requestContext", [clock], probe);
	}
}

/** The platform container that owns the shared services. */
export function createPlatformBuilder(probe: Probe) {
	const node = <N extends string>(name: N, ...deps: unknown[]) =>
		new Resource(name, deps, probe);
	return new ContainerBuilder()
		.registerSingletonFactory("probe", () => probe)
		.registerSingletonFactory("platformConfig", () => node("platformConfig"))
		.registerSingletonFactory("clock", () => node("clock"))
		.registerSingletonFactory(
			"logger",
			["platformConfig", "clock"],
			(config, clock) => node("logger", config, clock),
		)
		.registerSingletonFactory("metrics", ["platformConfig"], (config) =>
			node("metrics", config),
		);
}

export type PlatformContainer = ReturnType<
	ReturnType<typeof createPlatformBuilder>["build"]
>;

/** The application builder. It borrows four singletons from the platform. */
export function createApplicationBuilder(
	probe: Probe,
	platform: PlatformContainer,
) {
	const node = <N extends string>(name: N, ...deps: unknown[]) =>
		new Resource(name, deps, probe);
	return (
		new ContainerBuilder()
			.borrowSingletonFrom(platform, "probe")
			.borrowSingletonFrom(platform, "clock")
			.borrowSingletonFrom(platform, "logger")
			.borrowSingletonFrom(platform, "metrics")
			// Infrastructure
			.registerSingletonFactory("appConfig", () => node("appConfig"))
			.registerSingleton("featureFlags", FeatureFlags, ["probe", "appConfig"])
			.registerSingletonInterface(Tracing, Tracer, ["probe", "logger"])
			.registerSingletonFactory("pool", ["appConfig", "logger"], (c, l) =>
				node("pool", c, l),
			)
			.registerSingletonFactory("cache", ["appConfig", "metrics"], (c, m) =>
				node("cache", c, m),
			)
			.registerSingletonFactory("eventBus", ["logger", "tracing"], (l, t) =>
				node("eventBus", l, t),
			)
			.registerSingletonFactory("mailer", ["appConfig", "logger"], (c, l) =>
				node("mailer", c, l),
			)
			.registerSingletonFactory("objectStore", ["appConfig"], (c) =>
				node("objectStore", c),
			)
			.registerSingletonFactory(
				"searchIndex",
				(container) =>
					node(
						"searchIndex",
						container.get("appConfig"),
						container.get("logger"),
					),
				"appConfig",
				"logger",
			)
			.registerSingletonFactory("rateLimiter", ["cache", "clock"], (c, k) =>
				node("rateLimiter", c, k),
			)
			// Repositories
			.registerSingletonFactory(
				"restaurantRepository",
				["pool", "clock"],
				(p, k) => node("restaurantRepository", p, k),
			)
			.registerSingletonFactory("menuRepository", ["pool", "cache"], (p, c) =>
				node("menuRepository", p, c),
			)
			.registerSingletonFactory(
				"reservationRepository",
				["pool", "clock"],
				(p, k) => node("reservationRepository", p, k),
			)
			.registerSingletonFactory("guestRepository", ["pool"], (p) =>
				node("guestRepository", p),
			)
			.registerSingletonFactory("staffRepository", ["pool"], (p) =>
				node("staffRepository", p),
			)
			.registerSingletonFactory(
				"paymentRepository",
				["pool", "clock"],
				(p, k) => node("paymentRepository", p, k),
			)
			.registerSingletonFactory("invoiceRepository", ["pool"], (p) =>
				node("invoiceRepository", p),
			)
			.registerSingletonFactory(
				"reviewRepository",
				["pool", "searchIndex"],
				(p, s) => node("reviewRepository", p, s),
			)
			.registerSingletonFactory(
				"mediaRepository",
				["pool", "objectStore"],
				(p, o) => node("mediaRepository", p, o),
			)
			.registerSingletonFactory("notificationRepository", ["pool"], (p) =>
				node("notificationRepository", p),
			)
			.registerSingletonFactory(
				"auditRepository",
				(container) =>
					node(
						"auditRepository",
						container.get("pool"),
						container.get("clock"),
					),
				"pool",
				"clock",
			)
			.registerSingletonFactory(
				"outboxRepository",
				(container) =>
					node(
						"outboxRepository",
						container.get("pool"),
						container.get("eventBus"),
					),
				"pool",
				"eventBus",
			)
			.registerSingletonFactory(
				"availabilityRepository",
				["pool", "cache"],
				(p, c) => node("availabilityRepository", p, c),
			)
			.registerSingletonFactory("tagRepository", ["pool"], (p) =>
				node("tagRepository", p),
			)
			// Domain services
			.registerSingletonFactory(
				"auditService",
				["auditRepository", "clock"],
				(a, k) => node("auditService", a, k),
			)
			.registerSingletonFactory(
				"outboxService",
				["outboxRepository", "eventBus"],
				(o, e) => node("outboxService", o, e),
			)
			.registerSingletonFactory(
				"mediaService",
				["mediaRepository", "objectStore", "auditService"],
				(m, o, a) => node("mediaService", m, o, a),
			)
			.registerSingletonFactory(
				"menuService",
				["menuRepository", "mediaService", "cache"],
				(m, s, c) => node("menuService", m, s, c),
			)
			.registerSingletonFactory(
				"restaurantService",
				["restaurantRepository", "menuService", "tagRepository"],
				(r, m, t) => node("restaurantService", r, m, t),
			)
			.registerSingletonFactory(
				"availabilityService",
				["availabilityRepository", "restaurantService", "clock"],
				(a, r, k) => node("availabilityService", a, r, k),
			)
			.registerSingletonFactory(
				"guestService",
				["guestRepository", "auditService"],
				(g, a) => node("guestService", g, a),
			)
			.registerSingletonFactory(
				"staffService",
				["staffRepository", "auditService"],
				(s, a) => node("staffService", s, a),
			)
			.registerSingletonFactory(
				"notificationService",
				["notificationRepository", "mailer", "outboxService"],
				(n, m, o) => node("notificationService", n, m, o),
			)
			.registerSingletonFactory(
				"pricingService",
				["menuService", "featureFlags"],
				(m, f) => node("pricingService", m, f),
			)
			.registerSingletonFactory(
				"paymentService",
				["paymentRepository", "pricingService", "outboxService"],
				(p, r, o) => node("paymentService", p, r, o),
			)
			.registerSingletonFactory(
				"invoiceService",
				["invoiceRepository", "paymentService", "mailer"],
				(i, p, m) => node("invoiceService", i, p, m),
			)
			.registerSingletonFactory(
				"reservationService",
				(container) =>
					node(
						"reservationService",
						container.get("reservationRepository"),
						container.get("availabilityService"),
						container.get("guestService"),
						container.get("notificationService"),
					),
				"reservationRepository",
				"availabilityService",
				"guestService",
				"notificationService",
			)
			.registerSingletonFactory(
				"reviewService",
				["reviewRepository", "guestService", "searchIndex"],
				(r, g, s) => node("reviewService", r, g, s),
			)
			.registerSingletonFactory(
				"searchService",
				["searchIndex", "restaurantService", "reviewService"],
				(s, r, v) => node("searchService", s, r, v),
			)
			.registerSingletonFactory(
				"reportingService",
				["reservationService", "invoiceService", "tracing"],
				(r, i, t) => node("reportingService", r, i, t),
			)
			.registerSingletonFactory(
				"loyaltyService",
				["guestService", "paymentService"],
				(g, p) => node("loyaltyService", g, p),
			)
			.registerSingletonFactory(
				"waitlistService",
				["reservationService", "notificationService"],
				(r, n) => node("waitlistService", r, n),
			)
			.registerSingletonFactory(
				"schedulingService",
				["staffService", "availabilityService"],
				(s, a) => node("schedulingService", s, a),
			)
			.registerSingletonFactory(
				"exportService",
				["reportingService", "objectStore"],
				(r, o) => node("exportService", r, o),
			)
			// Multi-registrations
			.addSingletonFactory(
				"eventHandlers",
				["notificationService", "eventBus"],
				(n, e) => node("eventHandlers", n, e),
			)
			.addSingletonFactory(
				"eventHandlers",
				["searchService", "eventBus"],
				(s, e) => node("eventHandlers", s, e),
			)
			.addSingletonFactory(
				"eventHandlers",
				["loyaltyService", "eventBus"],
				(l, e) => node("eventHandlers", l, e),
			)
			.addSingletonFactory(
				"eventHandlers",
				["auditService", "eventBus"],
				(a, e) => node("eventHandlers", a, e),
			)
			.addSingletonFactory(
				"eventHandlers",
				(container) =>
					node(
						"eventHandlers",
						container.get("waitlistService"),
						container.get("eventBus"),
					),
				"waitlistService",
				"eventBus",
			)
			.addSingleton("healthChecks", PoolHealthCheck, ["probe", "pool"])
			.addSingleton("healthChecks", CacheHealthCheck, ["probe", "cache"])
			.addSingleton("healthChecks", MailerHealthCheck, ["probe", "mailer"])
			// Consumers of the groups
			.registerSingletonFactory(
				"healthMonitor",
				["healthChecks", "logger"],
				(checks, logger) => node("healthMonitor", checks, logger),
			)
			.registerSingletonFactory(
				"eventDispatcher",
				(container) =>
					node("eventDispatcher", container.getAll("eventHandlers")),
				"eventHandlers",
			)
			.registerSingletonFactory("archiveBucket", ["objectStore"], (o) =>
				node("archiveBucket", o),
			)
			// Declared dependencies that the factory looks up only later, after
			// the creation. Only the declared keys order its cleanup. The cleanup
			// is slow, so a dependency that does not wait for it starts too early.
			.registerSingletonFactory(
				"maintenanceJob",
				(container) => {
					const job = node("maintenanceJob");
					return Object.assign(job, {
						connect: () =>
							job.receive(
								container.get("archiveBucket"),
								container.getAll("healthChecks"),
							),
					});
				},
				"archiveBucket",
				"healthChecks",
			)
			// Transient values that the caller owns
			.registerTransientFactory("idGenerator", ["clock"], (k) =>
				node("idGenerator", k),
			)
			.registerTransientFactory("reservationMapper", ["idGenerator"], (i) =>
				node("reservationMapper", i),
			)
			.registerTransientFactory("invoiceMapper", ["idGenerator"], (i) =>
				node("invoiceMapper", i),
			)
			.registerTransientFactory("guestMapper", ["idGenerator"], (i) =>
				node("guestMapper", i),
			)
			// Request scope
			.registerScoped("requestContext", RequestContext, ["probe", "clock"])
			.registerScopedFactory("unitOfWork", ["pool", "requestContext"], (p, r) =>
				node("unitOfWork", p, r),
			)
			.registerScopedFactory(
				"currentUser",
				["requestContext", "staffService"],
				(r, s) => node("currentUser", r, s),
			)
			.registerScopedInterface(Authorization, RequestAuthorization, [
				"probe",
				"currentUser",
			])
			.registerScopedFactory(
				"createReservation",
				[
					"reservationService",
					"reservationMapper",
					"unitOfWork",
					"authorization",
				],
				(s, m, u, a) => node("createReservation", s, m, u, a),
			)
			.registerScopedFactory(
				"cancelReservation",
				["reservationService", "unitOfWork", "authorization"],
				(s, u, a) => node("cancelReservation", s, u, a),
			)
			.registerScopedFactory(
				"joinWaitlist",
				["waitlistService", "unitOfWork"],
				(w, u) => node("joinWaitlist", w, u),
			)
			.registerScopedFactory(
				"capturePayment",
				["paymentService", "unitOfWork", "rateLimiter"],
				(p, u, r) => node("capturePayment", p, u, r),
			)
			.registerScopedFactory(
				"issueInvoice",
				["invoiceService", "invoiceMapper", "unitOfWork"],
				(i, m, u) => node("issueInvoice", i, m, u),
			)
			.registerScopedFactory(
				"registerGuest",
				["guestService", "guestMapper", "unitOfWork"],
				(g, m, u) => node("registerGuest", g, m, u),
			)
			.registerScopedFactory(
				"publishMenu",
				["menuService", "unitOfWork", "authorization"],
				(m, u, a) => node("publishMenu", m, u, a),
			)
			.registerScopedFactory(
				"uploadMedia",
				(container) =>
					node(
						"uploadMedia",
						container.get("mediaService"),
						container.get("unitOfWork"),
						container.get("rateLimiter"),
					),
				"mediaService",
				"unitOfWork",
				"rateLimiter",
			)
			.registerScopedFactory(
				"submitReview",
				["reviewService", "unitOfWork", "currentUser"],
				(r, u, c) => node("submitReview", r, u, c),
			)
			.registerScopedFactory(
				"searchRestaurants",
				["searchService", "requestContext"],
				(s, r) => node("searchRestaurants", s, r),
			)
			.registerScopedFactory(
				"planShifts",
				["schedulingService", "unitOfWork", "authorization"],
				(s, u, a) => node("planShifts", s, u, a),
			)
			.registerScopedFactory(
				"exportReport",
				["exportService", "authorization"],
				(e, a) => node("exportReport", e, a),
			)
			.registerScopedFactory(
				"redeemPoints",
				["loyaltyService", "unitOfWork", "currentUser"],
				(l, u, c) => node("redeemPoints", l, u, c),
			)
			.registerScopedFactory(
				"sendNotification",
				(container) =>
					node(
						"sendNotification",
						container.get("notificationService"),
						container.get("requestContext"),
					),
				"notificationService",
				"requestContext",
			)
	);
}

/** The single-registration keys that the application resolves from its root. */
export const applicationSingletonKeys = [
	"probe",
	"clock",
	"logger",
	"metrics",
	"appConfig",
	"featureFlags",
	"tracing",
	"pool",
	"cache",
	"eventBus",
	"mailer",
	"objectStore",
	"searchIndex",
	"rateLimiter",
	"restaurantRepository",
	"menuRepository",
	"reservationRepository",
	"guestRepository",
	"staffRepository",
	"paymentRepository",
	"invoiceRepository",
	"reviewRepository",
	"mediaRepository",
	"notificationRepository",
	"auditRepository",
	"outboxRepository",
	"availabilityRepository",
	"tagRepository",
	"auditService",
	"outboxService",
	"mediaService",
	"menuService",
	"restaurantService",
	"availabilityService",
	"guestService",
	"staffService",
	"notificationService",
	"pricingService",
	"paymentService",
	"invoiceService",
	"reservationService",
	"reviewService",
	"searchService",
	"reportingService",
	"loyaltyService",
	"waitlistService",
	"schedulingService",
	"exportService",
	"healthMonitor",
	"eventDispatcher",
	"archiveBucket",
	"maintenanceJob",
] as const;

/** The multi-registration keys. */
export const applicationGroupKeys = ["eventHandlers", "healthChecks"] as const;

/** The transient keys, resolved from the root and from each scope. */
export const applicationTransientKeys = [
	"idGenerator",
	"reservationMapper",
	"invoiceMapper",
	"guestMapper",
] as const;

/** The scoped keys that each request scope resolves. */
export const applicationScopedKeys = [
	"requestContext",
	"unitOfWork",
	"currentUser",
	"authorization",
	"createReservation",
	"cancelReservation",
	"joinWaitlist",
	"capturePayment",
	"issueInvoice",
	"registerGuest",
	"publishMenu",
	"uploadMedia",
	"submitReview",
	"searchRestaurants",
	"planShifts",
	"exportReport",
	"redeemPoints",
	"sendNotification",
] as const;

/** The keys whose values the container does not own. */
export const transientKeys: ReadonlySet<string> = new Set<string>(
	applicationTransientKeys,
);
