---
title: Anti-patterns
description: Common wrong ways to use a dependency injection container, why they cause problems, and what to do instead.
---

Dependency injection is not an anti-pattern, but a container makes some mistakes
easy. This page shows the most common ones.

## The container as a service locator

:::danger[Wrong]{icon="error"}
The class receives the container and looks up what it needs.

```typescript
class CheckoutService {
  constructor(private readonly container: ServiceContainer<Services>) {}

  async placeOrder(amount: number): Promise<void> {
    await this.container.get('payments').charge(amount);
  }
}
```
:::

The constructor hides the dependency. A reader must search the methods for it,
and a test must build a whole container. `build()` cannot check the lookup. A
global container that each file imports has the same problems.

:::tip[Better]{icon="approve-check-circle"}
The class asks for the dependency itself.

```typescript
class CheckoutService {
  constructor(private readonly payments: PaymentClient) {}

  async placeOrder(amount: number): Promise<void> {
    await this.payments.charge(amount);
  }
}
```
:::

Call `get()` only at the edge of the application, for example in a request
handler or at startup. A [factory](/kizuna/guides/factories/#dependencies) can
also receive the container. Use that form only if the factory chooses a key at
runtime.

## Request data in a singleton

This service collects messages while a request runs. At the end, the request
handler takes them and sends one email.

:::danger[Wrong]{icon="error"}
All requests share the service, so they also share its messages.

```typescript
class Notifications {
  private readonly messages: string[] = [];

  add(message: string): void {
    this.messages.push(message);
  }

  /** Returns the collected messages and removes them. */
  takeAll(): string[] {
    return this.messages.splice(0);
  }
}

const container = new ContainerBuilder()
  .registerSingleton('notifications', Notifications)
  .build();

// Request A adds a message
container.get('notifications').add('Message of request A');

// Request B ends first
container.get('notifications').takeAll(); // ['Message of request A']
```
:::

Request B gets the message of request A, and request A gets no message. In a
test with one request at a time, this error often stays hidden.

:::tip[Better]{icon="approve-check-circle"}
Each request has its own scope and its own instance.

```typescript
class Notifications {
  private readonly messages: string[] = [];

  add(message: string): void {
    this.messages.push(message);
  }

  /** Returns the collected messages and removes them. */
  takeAll(): string[] {
    return this.messages.splice(0);
  }
}

const container = new ContainerBuilder()
  .registerScoped('notifications', Notifications)
  .build();

const requestA = container.startScope();
const requestB = container.startScope();

requestA.get('notifications').add('Message of request A');

requestB.get('notifications').takeAll(); // []
requestA.get('notifications').takeAll(); // ['Message of request A']
```
:::

A singleton can still work with request data. It receives the data as a method
argument and does not store it.
[Service lifetimes](/kizuna/guides/service-lifetimes/) explains the choice.

## A class with many dependencies

:::danger[Wrong]{icon="error"}
One class calculates the price, saves the order, takes the payment, and
sends the email.

```typescript
class CheckoutService {
  constructor(
    private readonly taxes: TaxTable,
    private readonly discounts: DiscountList,
    private readonly currencies: CurrencyConverter,
    private readonly orders: OrderRepository,
    private readonly payments: PaymentClient,
    private readonly mailer: Mailer,
  ) {}
}
```
:::

The class does too much. Dependency injection makes this visible, but it is not
the cause. Do not hide the parameters in the container or in one large object.

:::tip[Better]{icon="approve-check-circle"}
The parameters that belong together move to a class of their own.

```typescript
class PriceCalculator {
  constructor(
    private readonly taxes: TaxTable,
    private readonly discounts: DiscountList,
    private readonly currencies: CurrencyConverter,
  ) {}
}

class CheckoutService {
  constructor(
    private readonly prices: PriceCalculator,
    private readonly orders: OrderRepository,
    private readonly payments: PaymentClient,
    private readonly mailer: Mailer,
  ) {}
}
```
:::

## An interface for each class

:::danger[Wrong]{icon="error"}
The interface repeats the only class that implements it.

```typescript
interface IPriceCalculator {
  total(cents: number): number;
}

class PriceCalculator implements IPriceCalculator {
  total(cents: number): number {
    return Math.round(cents * 1.19);
  }
}

const Prices = interfaceToken<IPriceCalculator>()('prices');

const container = new ContainerBuilder()
  .registerSingletonInterface(Prices, PriceCalculator)
  .build();
```
:::

The interface is one more name to read and one more place to change. Kizuna does
not need it.

:::tip[Better]{icon="approve-check-circle"}
Register the class.

```typescript
class PriceCalculator {
  total(cents: number): number {
    return Math.round(cents * 1.19);
  }
}

const container = new ContainerBuilder()
  .registerSingleton('prices', PriceCalculator)
  .build();
```
:::

Add an [interface](/kizuna/guides/service-registration/#interfaces) when a second
implementation needs it, or when a module must not know the class.

## Everything in the container

:::danger[Wrong]{icon="error"}
A pure function and a data object are services.

```typescript
class Order {
  cents = 0;
}

const container = new ContainerBuilder()
  .registerSingletonFactory(
    'formatPrice',
    () => (cents: number) => `€${(cents / 100).toFixed(2)}`,
  )
  .registerTransient('order', Order)
  .build();

const order = container.get('order');
order.cents = 1999;
const price = container.get('formatPrice')(order.cents);
```
:::

Both get a key and a lifetime that they do not need. The order is also incomplete
until the code sets its values.

:::tip[Better]{icon="approve-check-circle"}
Call the function, and create the object with its values.

```typescript
class Order {
  constructor(readonly cents: number) {}
}

function formatPrice(cents: number): string {
  return `€${(cents / 100).toFixed(2)}`;
}

const order = new Order(1999);
const price = formatPrice(order.cents);
```
:::

Register an object if it has dependencies, holds a resource, or must be replaced
in a test.

## Before you add a container

If your application has only a few services, a container can cost more than it
gives. [When you do not need it](/kizuna/concepts/why-dependency-injection/#when-you-do-not-need-it)
lists these cases.
