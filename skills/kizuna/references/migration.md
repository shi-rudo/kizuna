# Migration

## From string interface registrations

Interface registrations now require an interface token. The token stores one fixed service key and the interface type.

### Before

```typescript
.registerSingletonInterface<ILogger, 'logger'>('logger', ConsoleLogger)
```

### After

```typescript
import { ContainerBuilder, interfaceToken } from '@shirudo/kizuna';

const Logger = interfaceToken<ILogger>()('logger');
new ContainerBuilder()
  .registerSingletonInterface(Logger, ConsoleLogger)
```

Apply the same change to `registerScopedInterface` and `registerTransientInterface`. Use the token with `container.get(Logger)`. Resolve the token of a scoped registration from a scope.

The token is the service key at runtime. Registration behavior does not change.

## From manual `new` chains

Replace hand-wired dependency graphs with the container.

### Before

```typescript
const logger = new Logger();
const config = new AppConfig();
const database = new DatabaseConnection(config);
const userRepo = new UserRepository(database, logger);
const orderRepo = new OrderRepository(database, logger);
const userService = new UserService(userRepo, orderRepo, logger);
```

### After

```typescript
import { ContainerBuilder, ContainerValidationError } from '@shirudo/kizuna';

const builder = new ContainerBuilder()
  .registerSingleton('logger', Logger)
  .registerSingleton('config', AppConfig)
  .registerSingleton('database', DatabaseConnection, ['config'])
  .registerScoped('userRepo', UserRepository, ['database', 'logger'])
  .registerScoped('orderRepo', OrderRepository, ['database', 'logger'])
  .registerScoped('userService', UserService, ['userRepo', 'orderRepo', 'logger']);

const issues = builder.validate();
if (issues.length > 0) throw new ContainerValidationError(issues);
const container = builder.build();
```

### Migration steps

1. Identify all classes that are instantiated with `new` and passed as dependencies.
2. Register each class with a string key. Choose singleton for shared or stateless services, scoped for per-request state, and transient when each consumer needs its own instance.
3. Pass the dependency keys as one array in the same order as the constructor parameters.
4. Call `validate()` to inspect the dependency graph before the build.
5. Replace `new` chains with `get()` calls. Resolve singleton and transient
   services from the root container. Resolve scoped services from a scope that
   `container.startScope()` creates: the root container rejects them.

## From tsyringe

tsyringe uses decorators and tokens. Kizuna uses interface tokens or string keys with explicit constructor dependencies.

### tsyringe

```typescript
import { injectable, inject, container } from 'tsyringe';

@injectable()
class UserService {
  constructor(
    @inject('IDatabase') private db: IDatabase,
    @inject('ILogger') private logger: ILogger,
  ) {}
}

container.registerSingleton<IDatabase>('IDatabase', PostgresDatabase);
container.registerSingleton<ILogger>('ILogger', ConsoleLogger);
const userService = container.resolve(UserService);
```

### Kizuna

```typescript
import { ContainerBuilder, interfaceToken } from '@shirudo/kizuna';

// No decorators — services are plain classes
class UserService {
  constructor(private db: IDatabase, private logger: ILogger) {}
}

const Database = interfaceToken<IDatabase>()('db');
const Logger = interfaceToken<ILogger>()('logger');

const container = new ContainerBuilder()
  .registerSingletonInterface(Database, PostgresDatabase)
  .registerSingletonInterface(Logger, ConsoleLogger)
  .registerSingleton('userService', UserService, [Database, Logger])
  .build();

const userService = container.get('userService');
```

### Key differences

| tsyringe | Kizuna |
| --- | --- |
| `@injectable()` on class | No decorator needed |
| `@inject('token')` on params | Explicit dependency token in registration |
| `container.resolve(Class)` | `container.get('key')` |
| Token strings are arbitrary | Tokens contain fixed string keys |
| Auto-registers with decorators | Explicit registration required |

## From inversify

inversify uses decorators, symbols, and binding syntax.

### inversify

```typescript
import { Container, injectable, inject } from 'inversify';

const TYPES = {
  Database: Symbol.for('Database'),
  Logger: Symbol.for('Logger'),
};

@injectable()
class UserService {
  constructor(
    @inject(TYPES.Database) private db: IDatabase,
    @inject(TYPES.Logger) private logger: ILogger,
  ) {}
}

const container = new Container();
container.bind<IDatabase>(TYPES.Database).to(PostgresDatabase).inSingletonScope();
container.bind<ILogger>(TYPES.Logger).to(ConsoleLogger).inSingletonScope();
container.bind(UserService).toSelf().inRequestScope();
```

### Kizuna

```typescript
import { ContainerBuilder, interfaceToken } from '@shirudo/kizuna';

// Interface tokens are strings at runtime
// No decorators — plain classes
class UserService {
  constructor(private db: IDatabase, private logger: ILogger) {}
}

const Database = interfaceToken<IDatabase>()('db');
const Logger = interfaceToken<ILogger>()('logger');

const container = new ContainerBuilder()
  .registerSingletonInterface(Database, PostgresDatabase)
  .registerSingletonInterface(Logger, ConsoleLogger)
  .registerScoped('userService', UserService, [Database, Logger])
  .build();
```

### Key differences

| inversify | Kizuna |
| --- | --- |
| `Symbol.for()` tokens | Branded string tokens |
| `@injectable()` + `@inject()` | No decorators |
| `.bind().to().inScope()` | `.registerSingleton()` / `.registerScoped()` |
| `inRequestScope()` | `registerScoped()`, resolved from `container.startScope()` |
| `container.get(TYPES.X)` | `container.get(Token)` |
| Supports property injection | Constructor injection only |

## From NestJS

NestJS has its own DI container. Kizuna replaces only the DI layer, not the framework.

### NestJS

```typescript
import { Injectable, Inject, Module } from '@nestjs/common';

@Injectable()
class UserService {
  constructor(@Inject('DATABASE') private db: IDatabase) {}
}

@Module({
  providers: [
    UserService,
    { provide: 'DATABASE', useClass: PostgresDatabase },
  ],
})
class AppModule {}
```

### Kizuna

```typescript
import { ContainerBuilder, interfaceToken } from '@shirudo/kizuna';

class UserService {
  constructor(private db: IDatabase) {}
}

const Database = interfaceToken<IDatabase>()('db');

const container = new ContainerBuilder()
  .registerSingletonInterface(Database, PostgresDatabase)
  .registerScoped('userService', UserService, [Database])
  .build();
```

NestJS `@Module` organizes providers into feature modules. In Kizuna, a module is a function that receives a builder, adds registrations, and returns the builder. Compose modules with `include()`. See [registration-patterns.md](registration-patterns.md).

## Migrating multi-provider patterns

Other DI frameworks use different syntax for registering multiple implementations.

### inversify multi-binding

```typescript
// inversify
container.bind<IPlugin>(TYPES.Plugin).to(AuthPlugin);
container.bind<IPlugin>(TYPES.Plugin).to(LoggingPlugin);
const plugins = container.getAll<IPlugin>(TYPES.Plugin);
```

```typescript
// Kizuna
const container = new ContainerBuilder()
  .addSingleton('plugins', AuthPlugin)
  .addSingleton('plugins', LoggingPlugin)
  .build();

const plugins = container.getAll('plugins');
```

### NestJS list of providers

NestJS has no multi-provider option. A factory provider collects the instances:

```typescript
// NestJS
@Module({
  providers: [
    AuthPlugin,
    LoggingPlugin,
    {
      provide: 'PLUGINS',
      useFactory: (auth: AuthPlugin, logging: LoggingPlugin) => [auth, logging],
      inject: [AuthPlugin, LoggingPlugin],
    },
  ],
})
```

```typescript
// Kizuna
const container = new ContainerBuilder()
  .addSingleton('plugins', AuthPlugin)
  .addSingleton('plugins', LoggingPlugin)
  .build();

const plugins = container.getAll('plugins');
```

### Key differences

| Framework | Multi-registration | Resolution |
| --- | --- | --- |
| inversify | Multiple `.bind()` to same symbol | `container.getAll(symbol)` |
| NestJS | None; a factory provider returns an array | `@Inject('TOKEN')` returns that array |
| tsyringe | `registerSingleton` with same token | `resolveAll(token)` |
| Kizuna | `addSingleton` / `addScoped` / `addTransient` | `container.getAll('key')` |
