# ADR-006: Scope Creation Strategy

## Status

Accepted. Revised on 2026-10-13: a scope creates its services on their first
resolution instead of when the scope starts, and a scope that outlives its
root cannot create services anymore. Revised on 2026-12-03: a scope uses the
wrapper of the root for a singleton and resolves it through the singleton
resolver of the root (ADR-015). Revised on 2026-12-08: a scope stops resolving
once its root starts its disposal, also for the services that it created
before. Revised on 2026-12-13: a cached value that is one of the values its
creation resolved is an alias; the registration that it came from owns its
cleanup, so a scope never closes a root singleton. Revised on 2026-12-16: the
root container rejects a scoped service by default with a
`ScopeRequiredError`; the build option `rootScopedServices: 'allow'` restores
the earlier behavior, in which the root also acts as a scope for scoped values.
Also revised on 2026-12-16: the alias rule compares a value with the values
that the services of the resolving container hold (for a scope, also the
values that its root holds), so a value that a factory returns after an
`await` is also an alias. Revised on 2026-12-24: each held value has the
registration of its owner, and the owner releases the value when it starts the cleanup. A
creation in another scope that receives the released object from a pool
therefore owns it. In the container that released it, the object stays an
alias. A late factory can return the object that was just cleaned up, or
receive it again from a pool. Kizuna cannot tell these cases apart, and a second
cleanup can give one lease to two users, so it accepts a lease that is not
returned at the shutdown.

This ADR defines registration replication for `startScope()`. ADR-003 defines
the public builder and container types.

## Context

A scoped service needs one value for each scope.
Singleton values must stay shared. Transient values must remain untracked.

The container can implement scopes with parent lookup chains or with replicated
registrations. Parent chains make resolution and ownership depend on another
container.

The first version replicated every registration when a scope started. A scope
over 1000 registrations then cost about 145 µs before it resolved a service.
Its disposal built the disposal graph over all registrations again, even if
the scope had created only a few services.

## Decision

A scope is an independent container. It does not look up scoped or transient
services in its parent, and it creates its own wrapper for each such
registration that it resolves.

Scoped and transient lifecycles create new lifecycle instances. Singleton and
borrowed singleton lifecycles stay shared. A scope uses the wrapper of the
root for them and resolves it through the singleton resolver of the root
(ADR-015).

Each new wrapper copies the service key, dependency keys, constructor metadata,
lifetime, and value-ownership metadata.

A scope does not record the wrapper of a shared lifecycle. Therefore, scope
disposal does not close or clean a singleton or borrowed singleton value.

### Shared catalog

`build()` creates one catalog of the registrations. It copies the lookup maps
and the registration order of the builder, so a later change to the builder
does not reach a built container. The root and all of its scopes share the
catalog. The order includes single registrations and all entries in
multi-registration groups.

When the root is disposed, the catalog drops the registrations. It keeps the
disposal plan, which the scopes that outlive the root still need to dispose
the services that they created.

### Wrappers on first resolution

A scope creates the wrapper of a registration when it resolves the key for the
first time, and keeps it for later lookups. `startScope()` therefore does not
depend on the registry size.

The scope creates the wrapper from the root wrapper of the registration, with
the replication rules above. A child scope does the same, so it does not
depend on its parent scope.

A scope cannot create a wrapper once the root starts its disposal. The root
marks this state before it closes its own lifecycles, so every first
resolution in its scopes fails from that moment on, in the sync and the async
path alike. The resolution fails with a `ServiceResolutionError` whose cause
is a `ContainerDisposedError`, as a shared singleton of a disposed root
already did. The services that the scope created before stop resolving at the
same moment, with the same error. Such a service can hold a singleton that the
root disposes, so a scope that kept serving it would hand out a value with a
disposed dependency. The scope can still dispose its services.

### Ownership

The root resolves through the maps of the catalog and owns the wrapper of
every registration from the start. It also cleans a singleton value that only
a scope resolved.

A scope has its own lookup maps and owns only the wrappers that it created. It
records a wrapper before it resolves it, so a factory that disposes its own
scope still closes the lifecycle that it runs in.

## Runtime behavior

```typescript
const root = new ContainerBuilder()
  .registerSingleton('logger', Logger)
  .registerScoped('requestContext', RequestContext)
  .registerTransient('command', Command)
  .build();

const firstScope = root.startScope();
const secondScope = root.startScope();

firstScope.get('logger') === secondScope.get('logger'); // true
firstScope.get('requestContext') === secondScope.get('requestContext'); // false
firstScope.get('command') === firstScope.get('command'); // false
```

By default, the root container is not a scope for scoped values. It throws a
`ScopeRequiredError` when it resolves a scoped service, also through a
transient service or a multi-registration key, and it caches nothing. Before
this rule, the root acted as an application-lifetime scope without notice. Two
background jobs that called `root.get('transaction')` shared one transaction,
and the root released it only at shutdown.

With `build({ rootScopedServices: 'allow' })`, the root keeps the earlier
behavior. It keeps one value of each scoped service until its disposal, and
every caller of the root shares this value. A scoped value in the root then
differs from the value in each child scope.

A scope can create another scope. The new scope uses the same catalog as its
source scope, and it keeps working after its source scope is disposed.

## Ownership and disposal

The container does not track its child scopes. The application must dispose each
child scope before it disposes the root container. A scope that outlives its
root cannot create services anymore. It cannot resolve the services that it
created before either, but it can still dispose them.

Scope disposal cleans owned scoped values. It clears transient lifecycle
configuration, but it cannot clean transient values because it does not track
them.

Scope disposal does not clean shared singleton values. The root owner cleans
these values. A borrower never cleans a borrowed singleton.

The disposal order follows ADR-011 over the full catalog. The catalog computes
the disposal plan and its layers on first use and again after a creation
observed a new key. An edge through a registration that the scope did not
create still orders the services around it.

Sync disposal sorts the services that the scope created by their layer in the
shared plan, and inside a layer by reverse creation order in the scope. Async disposal reduces the shared plan to the groups of the
created services. A reduced group depends on each created group that the
shared plan reaches from it through groups without created services, so the
order stays exact. A scope that created nothing has nothing to dispose.

## Consequences

Resolution does not need a parent-container lookup. Each scope has its own
wrappers and lookup maps.

`startScope()` takes constant time, also for the first scope of a root.

The first resolution of a key in a scope creates its wrapper. Later lookups
take one map lookup, as in the root.

Scope disposal does not build the full graph. Sync disposal takes
`O(k log k)` time for the k services that the scope created. Async disposal
takes time that grows with the part of the graph that the created services
reach, not with the registry size.

The root walks the same plan. In the benchmarks, the one-time disposal of a
root took up to about a fifth longer for sync disposal from 100 services on,
and up to about a tenth longer for async disposal, than with a plan built
inside the container, although the plan code did not change. A root disposes
once, so this cost stays in the order of microseconds.

Singleton identity stays stable across scopes. Scoped values stay isolated.
Transient values remain new for each resolution.
