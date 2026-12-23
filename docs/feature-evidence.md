# Feature Claims and Evidence

This matrix records the public feature claims for Kizuna. Each row links to
automated evidence and states the tested limit.

The runtime suite runs through `pnpm test`. The type suite runs through
`pnpm test:types`. The example suite runs through `pnpm test:examples`.

## Evidence matrix

| Claim | Automated evidence | Exact limit |
| --- | --- | --- |
| The builder infers fixed registry keys and the value type for `get()`. | [Public type tests](../tests/public-api-hardening.test-d.ts) | JavaScript and unsafe casts bypass compile-time checks. |
| Constructor dependencies use compile-time count, type, and position checks. | [Constructor dependency type tests](../tests/constructor-dependencies.test-d.ts), [key array tests](../tests/class-key-array.test.ts), and [key array type tests](../tests/class-key-array.test-d.ts) | Structural typing cannot distinguish keys that provide the same structural type. |
| Interface tokens connect one fixed string key with an interface type. | [Interface token type tests](../tests/interface-token.test-d.ts) | Interface conformance uses TypeScript structural typing. |
| One builder supports constructor, interface, and factory registrations. | [Container builder tests](../tests/container-builder.test.ts) | Only declared factory keys create validation edges. Cleanup order also uses the lookups that a creation makes before it returns. |
| Singleton, scoped, and transient lifecycles have distinct cache behavior. | [Lifecycle tests](../tests/container-builder.test.ts) | Kizuna does not export a custom lifecycle extension point. |
| Multi-registration preserves registration order and lifecycle behavior. | [Multi-registration tests](../tests/multi-registration.test.ts), [strict resolution tests](../tests/strict-multi-resolution.test.ts) | `getAll()` resolves only `add*()` keys and `get()` only single registrations; the wrong method fails at compile time and at runtime. |
| Build validation reports missing keys, cycles, and captive dependencies with stable issue codes and registration-aware paths. | [Structured validation tests](../tests/structured-validation.test.ts), [validation type tests](../tests/validation-api.test-d.ts), [factory validation tests](../tests/factory-dependency-validation.test.ts), and [multi-registration validation tests](../tests/multi-registration-validation.test.ts) | Deferred builds and undeclared factory lookups bypass static graph validation. |
| A factory can receive the values of its dependency keys instead of the container. The keys are declared dependencies for validation and cleanup order, and TypeScript types each parameter from its key. | [Injected factory dependency tests](../tests/injected-factory-dependencies.test.ts) and [injected factory dependency type tests](../tests/injected-factory-dependencies.test-d.ts) | A factory in the locator form still hides each lookup that it does not declare. A failed call in the new form reports its TypeScript error against the locator overload. |
| A realistic graph of 87 registrations in two containers declares every dependency. It type-checks in strict mode and passes validation. Each container cleans up a consumer before the values it received, also a group and a value that the consumer looks up only after its creation. | [Large declared graph tests](../tests/large-declared-graph.test.ts), [large graph type tests](../tests/large-declared-graph.test-d.ts), and [type cost test](../tests/large-declared-graph-type-cost.test.ts) | One fixed graph with every registration form. Across containers, the order holds because the test closes each scope before its root and the root before the platform. The type cost budget counts type instantiations with the pinned TypeScript version, not check time. |
| Every error that the public API can throw has an exported class with a literal code. | [Error contract tests](../tests/error-contracts.test.ts) and [error contract type tests](../tests/error-contracts.test-d.ts) | Internal invariant errors that the public API cannot reach stay generic. |
| A dependency key must be a non-empty string. | [Dependency-key validation tests](../tests/dependency-key-validation.test.ts) | TypeScript rejects most invalid keys before runtime. The runtime rule protects JavaScript and unsafe casts. |
| Validation workspace allocation grows linearly for many singleton roots and independent cycles. | [Graph scale tests](../tests/registration-graph-scale.test.ts) and [graph benchmarks](../benchmarks/registration-graph.bench.ts) | Issue paths and the issue count can still grow with the declared graph. |
| A singleton cannot resolve a scoped service, and the result does not depend on which container resolves the singleton first. | [Singleton resolution tests](../tests/singleton-owner-resolution.test.ts) | The check covers lookups through a Kizuna container. A value that a closure, a module variable, or a method parameter gives to a singleton stays outside it. |
| Child scopes isolate scoped values and share singleton values. By default, the root container rejects scoped services. | [Scope tests](../tests/container-builder.test.ts) and [root scoped service tests](../tests/root-scoped-services.test.ts) | With `rootScopedServices: 'allow'`, the root is also a scope. The root does not track child scopes. |
| `runInScope()` awaits the work, always disposes its scope, and keeps the error of the work. | [Run in scope tests](../tests/run-in-scope.test.ts) | It has no signal. For a time limit, use `startScope()` and `disposeAsync({ signal })`. |
| During shutdown, an alias leaves cleanup to its owner, a mixed group rejects closed cached values, and a surviving scope cleans up consumers before their observed dependencies. | [Alias ownership tests](../tests/alias-ownership.test.ts) and [shutdown during creation tests](../tests/shutdown-during-creation.test.ts) | The application disposes each scope. Alias detection covers dependencies resolved during creation, including the values their Promises fulfill with. |
| Kizuna handles rejections from discarded groups and aliases while leaving cached aliases delivered before or after a failed lookup to their callers. A failed group lookup adds no dependency across scopes. | [Shutdown tests](../tests/shutdown-during-creation.test.ts), [discarded aliases](../tests/fixtures/discarded-alias.mjs), [discarded groups](../tests/fixtures/discarded-group.mjs) and [shared Promise rejections](../tests/fixtures/shared-rejection.mjs) | Callers handle Promises they receive. Kizuna does not start lazy transient thenables. |
| Disposal cleans owned values in dependency-aware order and aggregates errors. The order uses declared keys and the keys that a creation resolved. | [Disposal order tests](../tests/disposal-order.test.ts), [observed lookup tests](../tests/observed-disposal-order.test.ts), [disposal error tests](../tests/disposal-errors.test.ts), and [failed resolution tests](../tests/failed-resolution.test.ts) | Transient values are untracked, also when a resolution fails, and independent async branches have no completion order. A lookup after an `await` in an `async` factory or after the creation adds no edge; a transient factory that receives the container records its own lookups for its registration. |
| Random graphs and random sequences of resolutions, late lookups, scope starts, and disposals match a lifecycle model. A singleton exists once per root, a scoped value once per container, and a transient value is new on each resolution. No singleton holds a scoped value: such a lookup fails, and validation reports the same graphs for the declared keys. A root that rejects scoped services fails each resolution that reaches one, also through a transient value or a group, with a `ScopeRequiredError`, and it never holds a scoped value. A disposed container rejects new work. A disposal cleans up each owned value once and no transient value. Factories also look up keys that they do not declare, also keys of later registrations, and a consumer can look up a transient value after its own creation. A dependency starts its cleanup only after its consumers finish, also with async cleanup hooks. The order follows the disposal plan: the declared keys, then the keys that each creation looked up, without an observed edge that would close a cycle. | [Lifecycle model test](../tests/lifecycle-model.test.ts) | Each suite run checks the same 300 cases from a fixed seed, with up to 9 keys, groups of up to 3 registrations, and up to 6 containers. Each case either keeps the default `rootScopedServices: 'reject'` or sets `'allow'`. The [property search workflow](../.github/workflows/property-search.yml) checks 20,000 cases from a random seed each night, on Node.js and on Bun. Factories are synchronous, and an async cleanup hook waits only for microtasks. The order check covers one disposal at a time; across containers, the model closes each scope before the root. A failure prints a seed, a path, and a replay path that repeat it. |
| Under every order that a deterministic scheduler picks for async factories, async cleanup hooks, disposal starts, a second disposal call, a lookup during disposal, and an abort signal, each disposal settles and no cleanup starts twice. Inside one container, a dependency starts its cleanup only after its started consumers finish, also after an abort, and each disposal keeps its concurrency limit. Without an abort that gives up on a cleanup, each fulfilled value is cleaned up once, and each disposal reports exactly the factory rejections that arrive after it started. | [Async interleaving test](../tests/async-interleavings.test.ts) | Each suite run checks the same 200 cases from a fixed seed, with up to 7 singleton and scoped keys and up to 2 scopes. The root allows scoped services, so the scenarios also resolve them through the root. The property search workflow checks 20,000 cases from a random seed each night. Kizuna owns only the order inside a container. After an abort, the test checks that a disposal reports only factory rejections and the abort reason, and that each owned value it never cleaned up is such a failure. A failure prints a seed and a path that repeat it. |
| A soak run of the built package serves request scopes on a long-lived root and on roots that close while scopes are still open. It uses async factories, async and sync cleanup hooks, groups, transients, retried factory failures, nested scopes, sync `dispose()`, cleanup hooks that throw, abort signals that fire during a slow cleanup, and a diagnostics listener that throws. Each owned resource is cleaned up once, after its consumers in the same container; only services that an abort leaves open stay open. | [Soak workflow](../.github/workflows/soak.yml), [soak script](../tests/soak/lifecycle-soak.mjs), and [soak smoke test](../tests/lifecycle-soak.test.ts) | A maintainer starts the workflow by hand; it runs for 3 hours by default, on Node.js and on Bun. The suite runs only a 2-second smoke run. The run fails when the heap after garbage collection grows by more than 10 % plus 4 MiB from the first to the last quarter; it does not see native memory. One fixed workload; it does not measure latency or throughput. |
| Singleton and scoped factories can expose stored Promise values. | [Promise factory tests](../tests/async-factory-disposal.test.ts) | Resolution stays synchronous, and the stored observer can have a different identity. |
| A domain container can borrow selected root-owned singletons without cleanup ownership. | [Borrowing tests](../tests/borrowed-singleton.test.ts) and [domain ownership tests](../tests/example-container-ownership.test.ts) | Kizuna does not enforce domain boundaries or cross-domain communication rules. |
| Test containers can replace service contracts without `any`. | [Documentation contract test](../tests/documentation-api.test.ts) | This check requires strict TypeScript and cannot protect JavaScript or unsafe casts. |
| The published package has no runtime dependency entries. | [Package contract test](../tests/documentation-api.test.ts) | The package still has development and peer dependencies. |
| CI covers Node.js, Bun, Deno, a packed Vite consumer build, and workerd through Miniflare. | [CI workflow](../.github/workflows/ci.yml), [package E2E workflow](../.github/workflows/e2e.yml), [built package lifecycle check](../tests/fixtures/package-lifecycle.mjs), and [workerd tests](../tests/edge-compat.test.ts) | CI does not run a browser, Vercel Edge, Deno Deploy, a Bun version other than `1.5.0`, a Deno version other than `2.9.8`, or Node.js before 22.12. The Bun and Deno jobs run on Linux only. |
| An optional listener receives typed diagnostic events, including cleanup failures that no caller waits for. | [Diagnostics tests](../tests/diagnostics.test.ts) and [diagnostics type tests](../tests/diagnostics.test-d.ts) | Events carry no durations, a cache hit produces no event, `DISPOSABLE_TRANSIENT` does not wait for a Promise value, `UNDECLARED_DEPENDENCY` counts only the lookups until a factory returns, and Kizuna never writes events to the console. |
| A consumer bundle that imports only `interfaceToken` keeps none of the container, resolution, diagnostics, validation, or borrowing code. | [Tree-shaking test](../tests/tree-shaking.test.ts), [package E2E workflow](../.github/workflows/e2e.yml), and [tree-shaking check](../tests/fixtures/check-tree-shaking.mjs) | The test uses the Vite version that the repository pins, and the E2E workflow uses the current Vite release. Both build one partial import. Another bundler or another import can keep more code. |
| The package stays within the [size budgets](#package-size). | [Package contents tests](../tests/package-contents.test.ts) | The budgets measure the Kizuna package. A consumer bundle also contains application code, and the tarball size can vary with the npm version. |
| Pull-request workflows run the listed gates for release-candidate changes. | [CI workflow](../.github/workflows/ci.yml) and [E2E workflow](../.github/workflows/e2e.yml) | The gates do not prove application fitness, load capacity, security, or production readiness. |

## Quality gates

The [CI workflow](../.github/workflows/ci.yml) runs these commands on Node.js
`22.12.x`, `24.x`, and `26.x`. `package.json` declares the same lower bound in
`engines`, and the [runtime support test](../tests/runtime-support.test.ts) keeps
both in sync:

- `pnpm build`
- `pnpm test`
- `pnpm test:types`
- `pnpm test:examples`

On Node.js `24.x`, the test step runs `pnpm coverage` instead of `pnpm test`.
It runs the same suite and fails when the coverage of `src` falls below a
[coverage threshold](#coverage-thresholds).

A Bun CI job runs `pnpm test:bun` on Bun `1.5.0`, on Linux amd64 and Linux
arm64. Vitest runs its workers on Bun, so the code under test runs on Bun. The
[runtime support test](../tests/runtime-support.test.ts) fails when the job
runs the suite on another runtime or another Bun version. The same job runs
the [PostgreSQL integration tests](../tests/integration/postgres.test.ts) with
`pnpm test:postgres` against a PostgreSQL `17` service container. They use the
SQL client that Bun includes, so the package gets no database dependency. They
cover a pool singleton with a reserved connection per request scope that is
released when its scope is disposed, a pool that closes with no connection
left open, an outbox that
an undeclared lookup flushes before the pool closes, and an aborted disposal
that leaves the pool open while a consumer still queries. Without
`KIZUNA_TEST_POSTGRES_URL` the tests are skipped; with it on another runtime,
a guard test fails. The job then runs the
[built package lifecycle check](../tests/fixtures/package-lifecycle.mjs), the
validation check, and the ESM and CommonJS check on Bun. These checks import
`dist` from the checkout through the package exports. Only the E2E workflow
checks a packed tarball, on Node.js. Node.js installs the dependencies
and builds the package in this job. The job does not measure coverage.

A Deno CI job runs `pnpm test:deno` on Deno `2.9.8`, on Linux amd64. Vitest runs
its workers on Deno, so the code under test runs on Deno. The runtime support test
fails when the job runs the suite on another runtime or another Deno version. The
job then runs the same three checks of the built package as the Bun job. It skips
one test: Deno itself fails at its exit when the global object is frozen. The
property search and the soak run do not use Deno.

The property tests use a fixed seed in these jobs, so each run checks the same
cases. The [property search workflow](../.github/workflows/property-search.yml)
runs them every night with a random seed and 20,000 runs per test, on Node.js
and on Bun. A failure prints the seed, the path, and the replay path that
repeat it.

The [soak workflow](../.github/workflows/soak.yml) runs the built package for
3 hours by default, on Node.js and on Bun. It is not part of the jobs above: a
maintainer starts it by hand. `pnpm test:soak` runs it locally;
`KIZUNA_SOAK_SECONDS` sets the duration.

The [mutation workflow](../.github/workflows/mutation.yml) changes the code in
`src` in small ways and runs the unit tests against each change. A maintainer
starts it by hand; `pnpm test:mutation` runs it locally. A change that no
test catches must have an entry in
[`tests/mutation/accepted`](../tests/mutation/README.md). The run fails when
such an entry is missing, incomplete, or fits more changes than its count, or
when an entry matches no change that the tests miss. Each entry gives a kind and a reason:
the change cannot be observed, changes only the text of a message, or
changes only the speed. On the run of December 18, 2026, over commit
`f371ac5`, the tests caught 2,305 of 2,532 changes, 43 of them by a timeout.
The other 227 have entries (101 not observable, 62 message text, 64 speed);
no test reaches 15 of them. The check does not prove an entry right; a
reviewer reads each reason. Tests that run the built package in a child
process do not see a change in `src`.

A separate CI job runs `pnpm check` once on Node.js `24.x`. It fails when
formatting, import order, or lint rules report an error. Unused imports and
shadowed variables count as errors.

The [package E2E workflow](../.github/workflows/e2e.yml) creates the package
tarball. It installs that tarball in a Vite React TypeScript project.

The package gate checks runtime exports, structured validation errors,
dependency cycles in `build()` and during resolution, ESM and CommonJS
interoperability, NodeNext declarations with `exactOptionalPropertyTypes`, the Vite consumer build, and tree
shaking of a consumer that imports only `interfaceToken`.

The runtime suite includes the [workerd compatibility tests](../tests/edge-compat.test.ts).
These tests run the built ESM bundle through Miniflare without `nodejs_compat`.

These quality gates do not certify an application for production use. A team
must evaluate Kizuna against its runtime, load, security, and support needs.

### Coverage thresholds

The thresholds in [`vitest.config.ts`](../vitest.config.ts) follow the risk of
each part of the runtime code. Files that contain only types are excluded.

- All runtime code: 96 % statements, 90 % branches, 99 % functions, 96 % lines
- `src/core/scopes/**`: 100 % statements, 100 % branches, 100 % functions, 100 % lines
- `src/core/services/**`: 95 % statements, 85 % branches, 95 % lines

The reasons:

- `src/core/scopes/**` holds the lifecycles. They decide when a value is
  created, cached, closed, and disposed, so each line and branch stays covered.
- `src/core/services/**` holds the disposal order, the service ownership, and
  the cleanup hooks. Its thresholds keep the measured level. The function
  threshold for all runtime code applies to it too.
- The thresholds of a pattern apply to all files of the pattern together.

The values were measured on 2026-12-08:

- All runtime code: 97.5 % statements, 92.5 % branches, 100 % functions,
  97.4 % lines
- `src/core/scopes/**`: 100 % for each measure
- `src/core/services/**`: 97.1 % statements, 87.2 % branches, 100 %
  functions, 96.9 % lines

## Package size

The [package contents tests](../tests/package-contents.test.ts) measure the
built package in every CI run. A test fails when a value exceeds its budget.

The values were measured on 2026-12-13, after the shutdown fixes for aliases and scopes.

- Root entry, minified ESM, gzip: 11.66 KiB, budget 14 KiB
- Shipped `dist/index.mjs`, gzip: 26.6 KiB, budget 32 KiB
- Packed tarball: 250.9 KiB, budget 320 KiB
- Unpacked package: 1122.2 KiB, budget 1408 KiB

Only the minified root entry has a strict budget. This value is the code that
a consumer bundle receives, and it matters most in edge runtimes. A raise of
this budget needs the approval of a maintainer, in a change of its own. A
feature change does not raise it.

On 2026-12-08, a maintainer raised this budget from 10 KiB to 11 KiB. The
fixes for disposal order, factory dependencies, and shutdown after
`1.0.0-rc.12` need more code than the 26 bytes that were left.

On 2026-12-13, a maintainer raised it again, from 11 KiB to 12 KiB. The
release-gate audit found two release blockers and two more bugs in disposal
and in the injected factory form. Their fixes need more code than the bytes
that were left.

On 2026-12-16, a maintainer raised it again, from 12 KiB to 12.5 KiB. The
follow-up audit for 1.0 found three more bugs: the root shared scoped values,
a value that a factory returned after an `await` was cleaned up by the wrong
owner, and the lookups of a transient service did not order cleanup. Their
fixes need about 340 bytes, and Bun compresses the bundle about 110 bytes
larger than Node.js.

On 2026-12-16, a maintainer raised it again, from 12.5 KiB to 13 KiB, for the
remaining fixes of the follow-up audit: the cleanup of what an aborted
disposal leaves behind, instances of thenable classes, and the cleanup order
of transient lookups.

On 2026-12-16, a maintainer raised it again, from 13 KiB to 13.5 KiB, for
the last fixes before 1.0: the `UNDECLARED_DEPENDENCY` diagnostic event, and
a scope whose lookups run opposite to those of another scope.

On 2026-12-22, a maintainer raised it again, from 13.5 KiB to 14 KiB, for a
fix from the audit of `1.0.0-rc.16`: alias detection hid an ignored rejection
of a cached factory Promise. The fix needs about 45 bytes, and 4 bytes were
left under Bun.

On 2026-12-16, a maintainer also raised the packed tarball budget from
288 KiB to 320 KiB, and the unpacked package budget from 1280 KiB to
1408 KiB, for the code, the declarations, and the documentation of the last
fixes before 1.0. The source maps contain the source twice, so each line of
source counts more than once.

On 2026-12-17, a maintainer raised the shipped bundle budget from 30 KiB to
31 KiB, for builder modules (`include()`). The shipped bundle keeps the
declaration comments, which are about a third of its size, and it had 121
bytes left.

On 2026-12-22, a maintainer raised it to 32 KiB, for the delivery tracking of
cached Promises after a failed resolution.

The other three budgets are 25 % above the values of 2026-11-16. Most of these
values are source maps, comments, the README, and the agent skill. These
budgets catch an unexpected jump, for example a file that the package includes
by mistake. The tests for the published file list also protect against such
files.

The minified value comes from an esbuild build of the root entry with all
exports. A consumer bundle that uses fewer exports can be smaller. The unpacked
package also contains the source maps, the type declarations, the README, and
the agent skill.
