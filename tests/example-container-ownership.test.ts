import { describe, expect, it } from "vitest";
import {
	createOrderDomainContainer,
	createSharedContainer,
	createUserDomainContainer,
} from "../examples/multiple-containers-domain-separation";

function expectEventBefore(
	events: readonly string[],
	consumer: string,
	dependency: string,
): void {
	expect(events).toContain(consumer);
	expect(events).toContain(dependency);
	expect(events.indexOf(consumer)).toBeLessThan(events.indexOf(dependency));
}

describe("the multiple-container example", () => {
	it("leaves synchronous disposal of every shared service to the shared container", () => {
		const sharedContainer = createSharedContainer();
		const sharedServices = {
			logger: sharedContainer.get("Logger"),
			email: sharedContainer.get("EmailService"),
			metrics: sharedContainer.get("IMetrics"),
		};
		const disposeCalls = { logger: 0, email: 0, metrics: 0 };
		for (const key of Object.keys(sharedServices) as Array<
			keyof typeof sharedServices
		>) {
			Object.assign(sharedServices[key], {
				dispose: () => {
					disposeCalls[key]++;
				},
			});
		}

		const userContainer = createUserDomainContainer(sharedContainer);
		const orderContainer = createOrderDomainContainer(sharedContainer);
		const userScope = userContainer.startScope();
		const orderScope = orderContainer.startScope();
		userScope.get("UserService");
		userScope.get("UserNotificationService");
		orderScope.get("OrderService");
		orderScope.get("PaymentService");

		userScope.dispose();
		orderScope.dispose();
		userContainer.dispose();
		orderContainer.dispose();
		expect(disposeCalls).toEqual({ logger: 0, email: 0, metrics: 0 });

		sharedContainer.dispose();
		expect(disposeCalls).toEqual({ logger: 1, email: 1, metrics: 1 });
	});

	it("leaves asynchronous disposal of every shared service to the shared container", async () => {
		const sharedContainer = createSharedContainer();
		const sharedServices = {
			logger: sharedContainer.get("Logger"),
			email: sharedContainer.get("EmailService"),
			metrics: sharedContainer.get("IMetrics"),
		};
		const disposeCalls = { logger: 0, email: 0, metrics: 0 };
		for (const key of Object.keys(sharedServices) as Array<
			keyof typeof sharedServices
		>) {
			Object.assign(sharedServices[key], {
				async [Symbol.asyncDispose](): Promise<void> {
					disposeCalls[key]++;
				},
			});
		}

		const userContainer = createUserDomainContainer(sharedContainer);
		const orderContainer = createOrderDomainContainer(sharedContainer);
		const userScope = userContainer.startScope();
		const orderScope = orderContainer.startScope();
		userScope.get("UserService");
		userScope.get("UserNotificationService");
		orderScope.get("OrderService");
		orderScope.get("PaymentService");

		await userScope.disposeAsync();
		await orderScope.disposeAsync();
		await userContainer.disposeAsync();
		await orderContainer.disposeAsync();
		expect(disposeCalls).toEqual({ logger: 0, email: 0, metrics: 0 });

		await sharedContainer.disposeAsync();
		expect(disposeCalls).toEqual({ logger: 1, email: 1, metrics: 1 });
	});

	it("disposes each domain service before its owned dependency", () => {
		const sharedContainer = createSharedContainer();
		const userContainer = createUserDomainContainer(sharedContainer);
		const orderContainer = createOrderDomainContainer(sharedContainer);
		const userScope = userContainer.startScope();
		const orderScope = orderContainer.startScope();
		const events: string[] = [];

		Object.assign(userScope.get("IUserRepository"), {
			dispose: () => events.push("user-repository"),
		});
		Object.assign(userScope.get("UserService"), {
			dispose: () => events.push("user-service"),
		});
		Object.assign(orderScope.get("IOrderRepository"), {
			dispose: () => events.push("order-repository"),
		});
		Object.assign(orderScope.get("OrderService"), {
			dispose: () => events.push("order-service"),
		});
		Object.assign(orderScope.get("IPaymentGateway"), {
			dispose: () => events.push("payment-gateway"),
		});
		Object.assign(orderScope.get("PaymentService"), {
			dispose: () => events.push("payment-service"),
		});

		userScope.dispose();
		orderScope.dispose();
		userContainer.dispose();
		orderContainer.dispose();

		expectEventBefore(events, "user-service", "user-repository");
		expectEventBefore(events, "order-service", "order-repository");
		expectEventBefore(events, "payment-service", "payment-gateway");

		sharedContainer.dispose();
	});

	it("disposes each domain service before its owned dependency asynchronously", async () => {
		const sharedContainer = createSharedContainer();
		const userContainer = createUserDomainContainer(sharedContainer);
		const orderContainer = createOrderDomainContainer(sharedContainer);
		const userScope = userContainer.startScope();
		const orderScope = orderContainer.startScope();
		const events: string[] = [];

		Object.assign(userScope.get("IUserRepository"), {
			async [Symbol.asyncDispose](): Promise<void> {
				events.push("user-repository");
			},
		});
		Object.assign(userScope.get("UserService"), {
			async [Symbol.asyncDispose](): Promise<void> {
				events.push("user-service");
			},
		});
		Object.assign(orderScope.get("IOrderRepository"), {
			async [Symbol.asyncDispose](): Promise<void> {
				events.push("order-repository");
			},
		});
		Object.assign(orderScope.get("OrderService"), {
			async [Symbol.asyncDispose](): Promise<void> {
				events.push("order-service");
			},
		});
		Object.assign(orderScope.get("IPaymentGateway"), {
			async [Symbol.asyncDispose](): Promise<void> {
				events.push("payment-gateway");
			},
		});
		Object.assign(orderScope.get("PaymentService"), {
			async [Symbol.asyncDispose](): Promise<void> {
				events.push("payment-service");
			},
		});

		await userScope.disposeAsync();
		await orderScope.disposeAsync();
		await userContainer.disposeAsync();
		await orderContainer.disposeAsync();

		expectEventBefore(events, "user-service", "user-repository");
		expectEventBefore(events, "order-service", "order-repository");
		expectEventBefore(events, "payment-service", "payment-gateway");

		await sharedContainer.disposeAsync();
	});
});
