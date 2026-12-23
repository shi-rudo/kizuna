---
title: Anti-patterns
description: Common wrong ways to use a dependency injection container, why they cause problems, and what to do instead.
---

Dependency injection is not an anti-pattern, but a container makes some mistakes
easy. This page shows the most common ones.

## The container as a service locator

This class receives the container and looks up what it needs:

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

Ask for the dependency itself:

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

A singleton serves all requests. If it stores the current user, the next request
can read the data of that user:

```typescript
class CurrentUser {
  id?: string;
}

const container = new ContainerBuilder()
  .registerSingleton('currentUser', CurrentUser) // Wrong: all requests share it
  .build();
```

In a test with one request at a time, this error often stays hidden.

Register the service with `registerScoped()`, and start one scope for each
request. A singleton that needs request data receives it as a method argument.
[Service lifetimes](/kizuna/concepts/service-lifetimes/) explains the choice.

## A class with many dependencies

A constructor with eight or ten parameters usually shows that the class does too
much. Dependency injection makes this visible, but it is not the cause.

Do not hide the parameters in the container or in one large object. Find the
parameters that belong together, and move that work to a class of its own. For
example, a checkout that uses a tax table, a discount list, and a currency
converter needs one price calculator.

## An interface for each class

An interface with only one implementation is one more name to read and one more
file to change. It has no benefit for the container, because Kizuna can register
the class directly.

Register the class. Add an [interface](/kizuna/guides/service-registration/#interfaces)
when a second implementation needs it, or when a module must not know the class.

## Everything in the container

Not every object is a service. A pure function, a date, or an order with its
items needs no key and no lifetime.

Import the function and call it. Create a data object with `new` where you need
it. Register an object if it has dependencies, holds a resource, or must be
replaced in a test.

## Before you add a container

If your application has only a few services, a container can cost more than it
gives. [When you do not need it](/kizuna/concepts/why-dependency-injection/#when-you-do-not-need-it)
lists these cases.
