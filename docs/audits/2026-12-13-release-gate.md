# Release audit · 13 December 2026

**Hold the release.** Two P1 findings let callers receive a resource after
cleanup. A scope can close a shared singleton, and a resolution already in
progress can return a closed value. Resolve both before release and rerun the
probes below.

This review covers [799ab32](https://github.com/shi-rudo/kizuna/commit/799ab32424864e2deca2893db1b72c4fccc6eccc)
for `kizuna-h8p`. The package manifest still says `1.0.0-rc.12`. All package
checks used a local build of this commit.

The original 13 criteria were unavailable. The table reconstructs them from
the six linked fixes, [accepted decisions](../adr/), [public contracts](../../README.md)
and [quality gates](../feature-evidence.md). Eight passed and five have open
findings. This review cannot certify the original checklist.

## Results

| # | Criterion | Result | Evidence |
| --- | --- | --- | --- |
| 1 | Singleton identity and captive dependency checks survive scope-first resolution | Pass | [Owner tests](../../tests/singleton-owner-resolution.test.ts) and a retained resolver through a transient after an await and scope disposal |
| 2 | Only the owner cleans a singleton, exactly once | Fail | P1 `kizuna-560` · returning a singleton from a scoped factory |
| 3 | F2 · Ordinary observed lookups order sync and async cleanup | Pass | [Observed order tests](../../tests/observed-disposal-order.test.ts) cover warm lookups, transients, failed lookups and plan reuse |
| 4 | F2 · A plain value returned during async shutdown cleans up before its dependencies | Fail | P2 `kizuna-1tr` · only the declared edge works in the probe below |
| 5 | F3 · Injected keys drive eager validation and runtime resolution | Pass | [Factory tests](../../tests/injected-factory-dependencies.test.ts) cover cycles, missing keys, captive dependencies, multi-registrations and promises |
| 6 | F3 · Each required factory argument has a corresponding key | Fail | P2 `kizuna-nqn` · variable-length arrays can supply too few arguments |
| 7 | F4 · Listener and error handler failures stay isolated | Pass | [Diagnostics tests](../../tests/diagnostics.test.ts) and a rejecting listener with a rejecting error handler |
| 8 | F7 · Calling disposal from a Promise value’s hook before its first await settles | Pass | [Hook tests](../../tests/async-dispose.test.ts) and a packed singleton calling its resolver’s `disposeAsync()` |
| 9 | F9 · A scope cannot hand out closed services once root shutdown begins | Fail | P1 `kizuna-6t2` · [new lookups fail](../../tests/scope-lifecycle.test.ts), but an in-flight lookup can succeed |
| 10 | F9 · Aborting shutdown bounds the wait and reports late failures | Pass | [Abort tests](../../tests/dispose-async-signal.test.ts) and a late rejection reported once through diagnostics |
| 11 | F10 · Sync disposal reports active async cleanup and concurrent callers share its outcome | Pass | [Concurrent calls](../../tests/async-dispose.test.ts) and two callers receiving the same aggregate error after abort |
| 12 | Factory and shutdown guidance agrees with the runtime | Fail | P3 `kizuna-ppf` · conflicting cleanup rules and incomplete API signature |
| 13 | Build, tests, coverage, benchmarks and package checks pass locally | Pass | Measurements and limits below |

## Reproductions

Run each snippet separately with `ContainerBuilder` imported from
`@shirudo/kizuna` in a consumer of the local tarball. The runtime examples
use JavaScript. The argument example uses strict TypeScript.

### P1 · A child closes a shared singleton (`kizuna-560`)

```js
let calls = 0;
const root = new ContainerBuilder()
  .registerSingletonFactory("pool", () => ({ dispose() { calls++; } }))
  .registerScopedFactory("alias", ["pool"], pool => pool)
  .build();
const scope = root.startScope();
const pool = scope.get("alias");
scope.dispose();
console.log(calls, root.get("pool") === pool); // 1, true
root.dispose();
console.log(calls); // 2
```

Both [cached registrations](../../src/core/scopes/cached-instance.ts) clean
the same object. Using `await disposeAsync()` on each owner gives the same
counts. Reject unsafe aliases or give cleanup to one owner. The counts should
be zero after scope disposal and one after root disposal.

### P1 · A resolution crosses shutdown (`kizuna-6t2`)

```js
const root = new ContainerBuilder()
  .registerSingletonFactory("pool", () => ({
    open: true, dispose() { this.open = false; }
  }))
  .registerScopedFactory("repo", c => {
    const pool = c.get("pool");
    root.dispose();
    return { pool };
  })
  .build();
const scope = root.startScope();
console.log(scope.get("repo").pool.open); // false
scope.dispose();
```

[Resolution](../../src/api/container.ts) checks the root before calling the
factory. Root disposal leaves the child lifecycle open. Starting async root
disposal inside the factory also exposes the closed pool. A second path uses
a debug listener that disposes the root on `SERVICE_CREATED`. A singleton
lookup then returns `undefined` after sync disposal or a cleaned object after
async disposal. Check the owner again before handing out a cached value and
preserve the disposal error across the scope boundary.

### P2 · A late consumer loses its observed edge (`kizuna-1tr`)

```js
const order = [];
let pending;
const root = new ContainerBuilder()
  .registerSingletonFactory("pool", () => ({ dispose() { order.push("pool"); } }))
  .registerSingletonFactory("outbox", c => {
    c.get("pool");
    pending = c.disposeAsync();
    return { dispose() { order.push("outbox"); } };
  })
  .build();
try { root.get("outbox"); } catch (error) {
  if (error.code !== "CONTAINER_DISPOSED") throw error;
}
await pending;
console.log(order); // ["pool", "outbox"]
```

Adding `"pool"` after the outbox factory reverses the order.
[ServiceCatalog.track](../../src/core/services/service-catalog.ts) commits
observations only after creation succeeds. Shutdown has already selected its
plan. Preserve successful lookups for the late value without adding edges
from failed lookups. The factory returns a plain object, so the documented
exception for late promises does not apply.

### P2 · A required string can be absent (`kizuna-nqn`)

```ts
const keys: "label"[] = [];
const root = new ContainerBuilder()
  .registerSingletonFactory("label", () => "ok")
  .registerSingletonFactory("test", keys, value => value)
  .build();
const result: string = root.get("test");
console.log(result); // undefined
```

TypeScript 7.0.2 accepts this with `strict` and `noUncheckedIndexedAccess`.
The [factory signature](../../src/api/container-builder.ts) maps an array
to a rest parameter with no minimum length. Require a tuple for required
positions or include the possibility of missing values.

### P3 · Conflicting guidance (`kizuna-ppf`)

The [gateway example](../../README.md#L231-L235) says cleanup cannot see
undeclared lookups. The [cleanup section](../../README.md#L651-L665) and
[ADR-011](../adr/011-dependency-aware-disposal-order.md) describe observed
lookups. Distinguish static validation from cleanup in the example and
evidence matrix. Include the optional signal in the
[API summary](../../README.md#L1140) to match the
[published interface](../../src/api/contracts/interfaces.ts).

## Verification

An initial run included tests from an unrelated nested checkout. The figures
below use a clean `git archive` of the reviewed commit with the checkout’s
installed dependencies on macOS arm64.

- Node 24.21.0 passed `pnpm build`, `pnpm check`, `pnpm coverage` and
  `pnpm benchmark`. Coverage reached 97.73% statements, 92.51% branches,
  100% functions and 97.66% lines. All configured thresholds passed.
- All 709 tests in 55 files passed on each of Node 22.12.0, 24.21.0,
  26.13.0 and Bun 1.4.4, including Miniflare with workerd. Type and example
  checks passed on all three Node versions. The runtime probes reproduced
  on all four runtimes.
- A separate React consumer installed the `pnpm pack` tarball. Runtime
  exports, lifecycle, validation, ESM/CommonJS interop, NodeNext types and
  the Vite 8.1.3 build passed. Vite warned about the fixture’s three
  intentional references to private exports. The tree-shaking fixture kept
  51 bytes. These local runs do not cover the hosted Linux runner matrix.
- The minified entry measured 11,084 bytes gzipped against 11,264 allowed.
  Shipped ESM measured 25,327 bytes gzipped. The npm dry run measured
  241,216 bytes packed and 1,086,503 unpacked. All four budgets passed.

The separate mutation review (`kizuna-9iy`) and model and soak tests
(`kizuna-638`) remain open. No result from either is assumed here.
