---
title: Anti-patterns
description: Common wrong ways to use a dependency injection container, why they cause problems, and what to do instead.
---

Dependency injection is not an anti-pattern, but a container makes some mistakes
easy. This page shows the most common ones.

## The container as a service locator

**Wrong:** the class receives the container and looks up what it needs.

```typescript
class CheckoutService {
  constructor(private readonly container: ServiceContainer<Services>) {}

  async placeOrder(amount: number): Promise<void> {
    await this.container.get('payments').charge(amount);
  }
}
```

The constructor hides the dependency. A reader must search the methods for it,
and a test must build a whole container. `build()` cannot check the lookup. A
global container that each file imports has the same problems.

**Better:** the class asks for the dependency itself.

```typescript
class CheckoutService {
  constructor(private readonly payments: PaymentClient) {}

  async placeOrder(amount: number): Promise<void> {
    await this.payments.charge(amount);
  }
}
```

Call `get()` only at the edge of the application, for example in a request
handler or at startup. A [factory](/kizuna/guides/factories/#dependencies) can
also receive the container. Use that form only if the factory chooses a key at
runtime.

## Request data in a singleton

**Wrong:** all requests share the object that holds the current user.

```typescript
class CurrentUser {
  id = '';
}

const container = new ContainerBuilder()
  .registerSingleton('currentUser', CurrentUser)
  .build();

// The request of Anna
container.get('currentUser').id = 'anna';

// The request of Ben, at the same time
container.get('currentUser').id = 'ben'; // Anna is now Ben
```

One user can see the data of another user. In a test with one request at a time,
this error often stays hidden.

**Better:** each request has its own scope and its own object.

```typescript
class CurrentUser {
  id = '';
}

const container = new ContainerBuilder()
  .registerScoped('currentUser', CurrentUser)
  .build();

const anna = container.startScope();
const ben = container.startScope();

anna.get('currentUser').id = 'anna';
ben.get('currentUser').id = 'ben'; // Anna is still Anna
```

A singleton that needs request data receives it as a method argument.
[Service lifetimes](/kizuna/concepts/service-lifetimes/) explains the choice.

## A class with many dependencies

**Wrong:** one class calculates the price, saves the order, takes the payment, and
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

The class does too much. Dependency injection makes this visible, but it is not
the cause. Do not hide the parameters in the container or in one large object.

**Better:** the parameters that belong together move to a class of their own.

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

## An interface for each class

**Wrong:** the interface repeats the only class that implements it.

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

The interface is one more name to read and one more place to change. Kizuna does
not need it.

**Better:** register the class.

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

Add an [interface](/kizuna/guides/service-registration/#interfaces) when a second
implementation needs it, or when a module must not know the class.

## Everything in the container

**Wrong:** a pure function and a data object are services.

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

Both get a key and a lifetime that they do not need. The order is also incomplete
until the code sets its values.

**Better:** call the function, and create the object with its values.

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

Register an object if it has dependencies, holds a resource, or must be replaced
in a test.

## Before you add a container

If your application has only a few services, a container can cost more than it
gives. [When you do not need it](/kizuna/concepts/why-dependency-injection/#when-you-do-not-need-it)
lists these cases.
