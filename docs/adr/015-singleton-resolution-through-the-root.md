# ADR-015: Singleton Resolution Through the Root

## Status

Accepted. Revised on 2026-12-16: the root container is no longer a scope of
its own by default. It rejects a scoped service with a `ScopeRequiredError`
(ADR-006); the build option `rootScopedServices: 'allow'` restores the
earlier behavior.

## Context

A root container owns each singleton. Until release `1.0.0-rc.12`, the
container that asked for a singleton first also created it. A singleton
factory then received that container as its parameter.

This design had three results:

1. When a scope resolved a singleton first, the factory received the scope. A
   lookup of a scoped service gave the value of that scope to the singleton.
   The singleton then served every later request with the value of the first
   request. Build validation did not see a lookup that the factory did not
   declare.
2. A singleton that kept its factory parameter kept a scope. After the
   disposal of that scope, each later lookup through the parameter failed.
3. Each container had its own resolution stack. A factory that resolved its
   own singleton through a second container ran a second time, and the root
   kept only one of the two values.

The result of a resolution also depended on which container asked first.

## Decision

A root container creates one singleton resolver. The root and all of its
scopes resolve each singleton through it. A scope uses the service wrapper of
the root for a singleton and never closes or disposes it.

A singleton factory receives the singleton resolver as its parameter. A
transient service that the singleton resolves receives the same resolver.
`ServiceContainerToken` resolves to the resolver itself.

The singleton resolver resolves singleton and transient services. It rejects a
scoped service with a `CaptiveDependencyError`. The check does not depend on
the resolution stack. Thus it also applies when a singleton keeps the resolver
and uses it after its creation or after an `await`. The error has the code
`CAPTIVE_DEPENDENCY` and the resolution chain of the resolver. Containers do
not wrap it in a `ServiceResolutionError`.

The singleton resolver owns nothing. `startScope()` starts a scope of the root.
`dispose()` and `disposeAsync()` dispose the root.

One resolution stack, the stack of the singleton resolver, holds each
singleton that Kizuna creates. A second resolution of such a singleton is a
`CircularDependencyError`, whichever container asks for it. The factory does
not run a second time. A multi-registration key also goes on this stack while
a root or a scope resolves a singleton under the key. When all services of the
key are singletons, the key stays on the stack for the whole key, which costs
less. When the key also holds a scoped or transient service, the key is on the
stack only while a singleton under it is resolved. A scoped or transient
service under the key can then resolve the key again in another scope without
a false cycle.

## Consequences

A singleton cannot get a scoped value through a Kizuna container. The rule
holds in both validation modes and for lookups that a factory does not declare.
An application that resolved a scoped service in a singleton factory now gets
a `CaptiveDependencyError`. The singleton can start a scope for one operation,
or it can receive the value as a method parameter.

The result of a resolution does not depend on which container asks first.

A scope never holds a wrapper for a singleton. The disposal of a scope cannot
close or clean a singleton.

`SERVICE_CREATED` reports `container: 'root'` for each singleton. The
resolution chain of a singleton, in this event and in the two chain errors,
starts at the first singleton. It does not contain the scoped or transient
service that asked for that singleton.

By default, the root container also rejects scoped services. It throws a
`ScopeRequiredError` with the code `SCOPE_REQUIRED` and the resolution chain of
the root. Containers do not wrap it in a `ServiceResolutionError`, as with a
`CaptiveDependencyError`. The singleton resolver keeps its own error: it
throws a `CaptiveDependencyError` for a scoped service, also when the build
option is `rootScopedServices: 'allow'`. With that option, `root.get()`
resolves a scoped service and keeps the value until the disposal of the root.

The check covers lookups through a Kizuna container. A value that a closure, a
module variable, or a method parameter gives to a singleton stays outside it.

## Alternatives

- **Give the value of the root to the singleton.** The singleton resolver
  could resolve a scoped service to the value that the root keeps. The
  singleton then no longer holds the value of a request, but it still holds a
  scoped value for the lifetime of the application. This is a captive
  dependency, so the lookup fails instead.
- **Check only while the factory runs.** A check on the resolution stack sees
  a lookup only during the synchronous creation of the singleton. It does not
  see a lookup after an `await` or through a parameter that the singleton
  kept. The rule therefore belongs to the resolver that the singleton holds.
- **Keep a creation flag in each lifecycle.** A flag also rejects a second
  resolution, but it does not know the resolution chain. One resolution stack
  for all singletons gives the same guarantee and the complete chain.

## Related ADRs

- [Scope creation](./006-scope-creation-strategy.md)
- [Fail-fast error handling](./007-fail-fast-error-handling.md)
- [Factory function signature](./009-factory-function-signature.md)
- [Diagnostic events](./013-diagnostic-events.md)
