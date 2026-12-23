---
title: Why dependency injection?
description: What dependency injection is, what it solves, what a container adds, and when you do not need one.
---

## What it is

Dependency injection means that an object receives the objects that it needs. It
does not create them or look them up. In most cases, it receives them as
constructor parameters.

A dependency injection container is a tool that creates these objects and
connects them for you. Kizuna is such a container. You can use dependency
injection without one.

## The problem it solves

This service creates the mailer that it uses:

```typescript
class SignupService {
  private readonly mailer = new SmtpMailer('smtp://mail.example.com');

  async signUp(email: string): Promise<void> {
    await this.mailer.send(email, 'Welcome!');
  }
}
```

The class decides three things that are not its job: which mailer it uses,
how to configure it, and how long it lives. A test of `signUp()` sends a real
email. A second service that does the same opens a second connection.

## The same class with dependency injection

The class now receives the mailer:

```typescript
class SignupService {
  constructor(private readonly mailer: Mailer) {}

  async signUp(email: string): Promise<void> {
    await this.mailer.send(email, 'Welcome!');
  }
}
```

The application passes the real mailer, and a test passes a fake one. The
constructor shows every dependency of the class.

This needs no library. The code that creates the objects and connects them is
normal code in one place, usually at the start of the program:

```typescript
const mailer = new SmtpMailer('smtp://mail.example.com');
const signupService = new SignupService(mailer);
```

## What a container adds

Connecting objects by hand works well while there are few of them and all of them
live as long as the program. It becomes harder when objects have different
lifetimes. Then the code must also answer these questions:

- Which objects does the whole application share, and which ones belong to one
  request?
- In which order must the code close them, also when one of them fails?
- Does a shared object hold an object of a request that already ended?

A container answers them from a list of registrations. In this example,
`SignupService` also stores the user in a transaction of the request:

```typescript
const container = new ContainerBuilder()
  .registerSingletonFactory('pool', () => new DatabasePool(databaseUrl))
  .registerSingletonFactory('mailer', () => new SmtpMailer(smtpUrl))
  .registerScoped('transaction', Transaction, ['pool'])
  .registerScoped('users', UserRepository, ['transaction'])
  .registerScoped('signupService', SignupService, ['users', 'mailer'])
  .build();
```

Kizuna uses this list for four tasks:

- It creates each service when a consumer first needs it. The
  [lifetime](/kizuna/concepts/service-lifetimes/) decides how long Kizuna shares it.
- It gives each request its own [scope](/kizuna/guides/scopes/).
- It [cleans up](/kizuna/guides/disposal/) consumers before their dependencies.
  For this, a service such as `DatabasePool` needs a `dispose()` method.
- It [rejects](/kizuna/guides/validation/) a missing dependency, a cycle, and a
  singleton that holds a scoped service.

Your classes do not change. They have normal constructors and no decorators, and
they do not import Kizuna. You can still create them by hand, for example in a
unit test.

## When Kizuna fits

- A server or a worker has services for each request, job, or transaction.
- Several resources need cleanup in a fixed order, for example a pool, a queue,
  and a cache.
- Many services share dependencies, and each new one changes the setup code in
  several places.
- Tests or environments replace some services and keep the others.

## When you do not need it

- **A small program.** For a script, a small tool, or an application with a few
  services, connect the objects by hand. That is shorter and easier to follow.
- **Pure functions.** A function without state or external resources needs no
  injection. Import it and call it.
- **A library.** Accept dependencies as parameters, and let the application
  decide how to create them. Do not make a container part of your public API.
- **A framework with its own container.** Use that one. Two containers in one
  application have two sets of rules for lifetimes.
- **One implementation, no state, no cleanup, and no need to replace it in a
  test.** An import is enough.

Dependency injection and a container are two decisions. You can write classes
with constructor dependencies today and add a container later, when the setup code
becomes hard to maintain.

## What it costs

- **Indirection.** The code that uses a service no longer shows which class it
  gets. You find that in the registrations.
- **String keys.** TypeScript checks the keys, but renaming a class does not
  rename its key.
- **New rules.** The team must know lifetimes, scopes, and disposal. A wrong
  lifetime is a real bug, for example request data in a singleton.
- **Lookups at runtime.** Kizuna cannot validate a lookup inside a factory that
  you do not [declare](/kizuna/guides/factories/#dependencies).

## Is dependency injection an anti-pattern?

No. A class that receives its dependencies as constructor parameters is normal
code. But some ways to use a container are anti-patterns, and most of the
criticism is about them.

### The container as a service locator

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

### Other anti-patterns

| Anti-pattern | Problem | Instead |
| --- | --- | --- |
| An interface for each class | With one implementation, it is only one more name to read. | Register the class. Add an interface when a second implementation needs it. |
| A class with many dependencies | The class does too much. Dependency injection makes this visible, but it is not the cause. | Split the class. Do not hide the dependencies in a container or in one large object. |
| Everything in the container | Pure functions and simple data objects get keys and lifetimes that they do not need. | Import the function, or create the object with `new`. |
| Request data in a singleton | One user can see the data of another user. | Use a [scoped service](/kizuna/concepts/service-lifetimes/#scoped). |

One part of the criticism is true for each container: it adds indirection and new
rules. If these [costs](#what-it-costs) are higher than the benefit, connect the
objects by hand.

To try Kizuna, use the [Quick Start](/kizuna/quick-start/). To choose how long a
service lives, read [Service lifetimes](/kizuna/concepts/service-lifetimes/).
