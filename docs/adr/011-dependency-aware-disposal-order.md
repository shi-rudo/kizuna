# ADR-011: Dependency-Aware Disposal Order

## Status

Accepted. Revised on 2026-12-08: the graph also holds the keys that the
creation of a value resolved, and sync disposal disposes the value that was
created last first inside a layer. See the revision below. Revised on
2026-12-16: a transient factory that receives the container records its
lookups for the transient registration, also outside a cached creation. Revised
on 2026-12-24: an alias has an edge to the key that owns its value. Revised on
2026-12-27: a transient that returns an object with an owner has this edge too.

## Context

The registration API records the dependency keys for each constructor. The container resolves these dependencies before it creates a consumer.

The old disposal path ignored these keys. Sync disposal used storage order, and async disposal started all cleanup at the same time.

A dependency sometimes closed before its consumer completed cleanup. This behavior made database clients and similar resources unsafe during shutdown.

## Decision

The container creates a disposal graph from the declared dependency keys. Each graph edge points from a consumer to its dependency.

A dependency key can identify one service or a multi-registration group. The graph includes each service in that group.

The container puts circular components into one group. It then processes the graph in consumer-first layers.

Sync disposal invokes the services of each layer in reverse creation order (see the revision below). Async disposal starts the root groups in parallel.

Async disposal starts each dependency group after all its consumer groups settle. Unrelated graph branches do not block one another.

The build option `maxAsyncDisposalConcurrency` limits how many cleanup hooks run at once, for the root container and its scopes. A hook that finds no free slot waits; a released slot goes to the hook that has waited longest. The limit protects shared resources such as connection pools and file handles when a container owns many async resources. It does not change the order: a dependency group still starts only after its consumer groups settle.

Without the option, every ready hook starts at once, as before the option existed. A default limit would make the shutdown of a container with many slow hooks take longer, and platforms such as Kubernetes stop a process after a fixed grace period. An application that owns many async resources chooses its limit against that period.

The container keeps one order across single registrations and multi-registrations.

Async order between independent branches depends on completion timing. If cleanup order is required, applications must declare a dependency.

Factory registrations can declare dependency keys after the factory. These keys add edges to the disposal graph.

## Revision 2026-12-08: observed lookups

Before this revision, only declared keys added edges. A factory that looked up
a dependency without declaring it got no edge. Registration order then decided.
`dispose()` could close a pool before the outbox that flushes to it, and
`disposeAsync()` started both cleanups at once. Applications often use
undeclared lookups. One application had 123 of them and no declared edge.

The container now records observed edges. While a singleton or scoped value is
created, each key that its factory or constructor resolves is a dependency of
its registration. This includes the keys that a transient service resolves
while it is created inside that creation. A transient factory that receives
the container also records its keys for its own registration, inside or
outside a cached creation, so a consumer that declares the transient key and
looks the value up later is cleaned before them. A transient that such a
transient resolves records its own keys, and the outer one records the key of
the inner one; a transient that receives its declared dependencies records
no lookup, so its lookups during its creation count for the transient or the
creation around it. The edge is
the same for every value of the registration, so a lookup in one scope also
orders the services of other scopes.

The root, its scopes, and its singleton resolver share one list of the values
that are being created. A scoped value that looks up a singleton therefore
gets an edge although the two resolve on different containers. The edge
matters for the root, which owns both values when the root itself resolves the
scoped service. A scope never disposes a singleton, so the edge does not delay
the disposal of a scope.

Only a creation records an edge, and only for a lookup that succeeds. Each
resolution step inside a creation collects its keys first. It passes them on
when it succeeds, and the creation records them when it succeeds. A factory
can catch a failed lookup, also the error of a transient service that looked
up other keys first, and that lookup adds no edge. A cached value resolves
nothing, so a warm resolution step outside a creation costs a length check and one field read
of the shared list. A step inside a creation also collects its keys in a small
set.

A creation can start the disposal, for example a factory that calls
`disposeAsync()` of its own container. The plan then takes the lookups that
running creations made so far, so the late value of such a factory is cleaned
up before the services that it looked up. A resolution step that still runs,
for example a transient that started the disposal, counts with its key and
its lookups so far for the creation below it. These lookups count for that
plan only. The catalog does not keep them, because the creation can still fail,
and a failed creation keeps no edge for later scopes.

A lookup counts for the creation that runs at that moment, also when other
code makes it, for example a singleton that kept its container and is called
while another value is created. When two observed edges would form a cycle,
the plan keeps the edge that it adds first. It adds the observed edges of
singleton and scoped registrations first and those of transient registrations
after them, each in registration order. A lookup of a transient therefore
cannot displace an edge of a created value (revised on 2026-12-16).

Two scopes can look up in opposite directions, for example one scope whose
`uow` looked up `auditLog` and a later scope whose `auditLog` looked up
`uow`. The shared plan keeps the edge of the registration that comes first. A
scope whose own lookups the shared plan dropped therefore builds a plan of its
own at its disposal: the lookups of the scoped values that it created, also
those of a creation that still runs, come right after the declared edges, in
the registration order of their consumers, and the other observed edges
follow. Each scoped value keeps the keys that its creation resolved for this.
A scope whose lookups the shared plan kept uses the shared plan, and scopes
with the same lookups share their plan until a new lookup drops it, so only
such conflicts cost an extra plan. The root does the same for the singletons and
scoped values that it created (revised on 2026-12-25). Once the root released
its registrations, a scope keeps the plan that the root had then (revised on
2026-12-16).

A creation can return a value that another registration owns, without a lookup
of its key. An example is a factory that returns a value from a service that it
injected. The alias then gets an observed edge to the owner. Its consumers use
the value, so they are cleaned up before the owner. The edge of an async alias
exists when its Promise settles. If the Promise settles during a running
disposal, the plan of that disposal does not change (revised on 2026-12-24).

A transient registration that returns an object that another registration
already holds gets the same edge, and so does the cached creation around it. The
check costs about 10 ns for each transient value. An owner that receives the
object later gives no edge. For that, the container would have to note each
transient value with its user. A tested version made a scope with three transient
factories about 45 % slower. Its notes also outlived failed creations and closed
scopes, so an object from a pool could add a false edge that displaced a true
one. A transient Promise gets no edge to the owner of its settled value: a
handler on the Promise would hide a rejection that nobody handles.

Such an edge has the same limits as a lookup of the owner by the transient
factory. If it closes a cycle with an observed edge of another transient, the
plan keeps the edge of the registration that comes first. Declared edges always
win (revised on 2026-12-27).

The plan uses declared and observed edges. Independent services stay parallel
in `disposeAsync()`, and only real dependencies wait. Declared edges come
first. The plan drops an observed edge that would close a cycle, so a lookup
cannot undo a declared order or merge two services into one group. A declared
cycle still becomes one group. The catalog keeps the
plan and builds it again only after a creation observed a new key. After the
root released its registrations, the plan stays as it is.

Inside a sync layer, the service whose value finished its creation last is
disposed first. A later value can use an earlier one in a way that no edge
shows. Before this revision, registration order decided. The layers come from
the shared plan, so a scope uses the same layers as its root and the creation
order of its own values. Uncreated services go last in their layer. The async
start order of independent groups does not change: the root groups start in
registration order, and the other groups start in the order in which they
become ready.

Kizuna cannot observe two kinds of lookup:

- A lookup after an `await` in an async factory. The creation ends when the
  factory returns its Promise.
- A lookup after the creation, for example by a singleton that keeps its
  container and resolves a service later.

For these lookups, declare the key after the factory, or let the constructor
receive the dependency.

## Consequences

- Consumer cleanup can use a declared dependency until the consumer cleanup completes.
- Independent cleanup stays parallel in the async path, up to the concurrency limit.
- Multi-registration dependencies use the same order as single registrations.
- A cycle cannot have a valid internal disposal order. Sync disposal orders the services of a cycle by reverse creation order. Async disposal starts them together.
- The graph plan takes `O((V + E) log V)` time and `O(V + E)` memory for declared edges. Each new observed edge adds one search of the graph, `O(V + E)`, to check that it closes no cycle. `E` counts declared and observed edges.
- A built container computes the plan on first use and again after a new observed edge. The root and its scopes share it. A container skips the registrations that it does not own, but an edge through such a registration still orders the services around it.
- Declared factory dependencies use the same cleanup order as constructor dependencies.
