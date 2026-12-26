# Tests and checks

This page is for contributors. For users, the documentation has the page
[How Kizuna is tested](../docs/src/content/docs/reference/how-kizuna-is-tested.md). The workflows in
[`.github/workflows`](../.github/workflows) are the source for versions,
platforms, and options.

## On each pull request

| Command | What it checks |
| --- | --- |
| `pnpm check` | Formatting, import order, and lint rules |
| `pnpm build` | The package. Run it before the tests, because some tests use `dist`. |
| `pnpm test` | The test suite. `pnpm coverage` runs the same suite with the thresholds in [`vitest.config.ts`](../vitest.config.ts). |
| `pnpm test:types` | The public types |
| `pnpm test:examples` | The examples |
| `pnpm test:bun` | The test suite on Bun |
| `pnpm test:deno` | The test suite on Deno |
| `pnpm test:postgres` | On Bun: a pool, request scopes, and a server that receives `SIGTERM` under load, with a real PostgreSQL. Set `KIZUNA_TEST_POSTGRES_URL`, or the tests are skipped. |
| `pnpm test:postgres:node` | The same server shutdown on Node.js |

[`ci.yml`](../.github/workflows/ci.yml) runs these commands and checks the built
package on each runtime. [`e2e.yml`](../.github/workflows/e2e.yml) packs the
package and installs it in a new Vite project.

## At night

[`property-search.yml`](../.github/workflows/property-search.yml) runs the property
tests with random seeds. A property test checks a rule against many generated
cases. The normal test suite uses a fixed seed, so it checks the same cases each
time. A failure prints the values that repeat it.

## By hand

| Command | Workflow | What it checks |
| --- | --- | --- |
| `pnpm test:mutation` | [`mutation.yml`](../.github/workflows/mutation.yml) | Changes the source code in small ways. The tests must notice each change. Read the [mutation test guide](mutation/README.md). |
| `pnpm test:soak` | [`soak.yml`](../.github/workflows/soak.yml) | Runs the built package for hours, and looks for wrong cleanups and memory growth. `KIZUNA_SOAK_SECONDS` sets the duration. |

## What the checks do not show

No check measures latency, throughput, or security. The checks do not certify an
application for production use.
