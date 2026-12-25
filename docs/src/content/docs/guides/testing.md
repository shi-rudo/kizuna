---
title: Testing
description: Test services with typed test doubles and a fresh container for each test.
---

Build a new container for each test and register test doubles under the keys that
the service needs. TypeScript checks that each double fits the constructor, so no
cast is necessary.

## Example

```typescript
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ContainerBuilder } from '@shirudo/kizuna';

interface User {
  id: string;
  name: string;
}

interface UserDatabase {
  createUser(name: string): User;
}

interface UserLogger {
  log(message: string): void;
}

class UserService {
  constructor(
    private database: UserDatabase,
    private logger: UserLogger,
  ) {}

  createUser(input: { name: string }): User {
    this.logger.log(`Creating ${input.name}`);
    return this.database.createUser(input.name);
  }
}

class MockDatabase implements UserDatabase {
  readonly createdNames: string[] = [];

  createUser(name: string): User {
    this.createdNames.push(name);
    return { id: 'test-1', name };
  }
}

class MockLogger implements UserLogger {
  readonly messages: string[] = [];

  log(message: string): void {
    this.messages.push(message);
  }
}

function createTestContainer() {
  return new ContainerBuilder()
    .registerSingleton('Logger', MockLogger)
    .registerSingleton('Database', MockDatabase)
    .registerScoped('UserService', UserService, ['Database', 'Logger'])
    .build();
}

type TestContainer = ReturnType<typeof createTestContainer>;
type TestScope = ReturnType<TestContainer['startScope']>;

describe('UserService', () => {
  let testContainer: TestContainer;
  let scope: TestScope;

  beforeEach(() => {
    testContainer = createTestContainer();
    scope = testContainer.startScope(); // UserService is scoped
  });

  afterEach(() => {
    scope.dispose();
    testContainer.dispose();
  });

  it('creates a user with typed test doubles', () => {
    const userService = scope.get('UserService');
    const user = userService.createUser({ name: 'Test User' });

    expect(user).toEqual({ id: 'test-1', name: 'Test User' });
    expect(testContainer.get('Database').createdNames).toEqual(['Test User']);
  });
});
```

Dispose the scope before the container, as in the application.

## Doubles for the container

If a function receives the container, pass it a real container with test doubles, as
above. An object that implements `ServiceContainer` by hand needs all methods of the
interface. Write the return type of `runInScope()` in full, because TypeScript does not
accept the inferred type:

```typescript
async runInScope<T>(work: (scope: ServiceContainer<Services>) => T): Promise<Awaited<T>> {
  return await work(this);
}
```

## Reuse the registrations of the application

Two variants must not share one builder. Put the common registrations in a
function, and let the application and the tests each add their own services. Read
[Variants of one base configuration](/kizuna/guides/modules-and-containers/#variants-of-one-base-configuration).
A [module](/kizuna/guides/modules-and-containers/#modules) also works: a test includes the
module and registers doubles for the keys that the module needs.
