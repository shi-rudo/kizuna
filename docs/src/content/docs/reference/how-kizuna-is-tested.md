---
title: How Kizuna is tested
description: What the tests of Kizuna check, the result of the last soak test, and what the tests do not show.
---

A container that cleans up in the wrong order, or not at all, can work for days
before a problem shows. For this reason, Kizuna has tests for long runs and unusual
timing, in addition to its test suite.

| Test | When it runs | Question that it answers |
| --- | --- | --- |
| [Test suite](#test-suite) | On each pull request | Does each documented behavior work on each runtime? |
| [Property tests](#property-tests) | On each pull request, and each night with random cases | Do the lifecycle rules hold for service graphs and timings that nobody wrote by hand? |
| [Mutation test](#mutation-test) | Started by hand | Does a test fail when the code is wrong? |
| [Soak test](#soak-test) | Started by hand | Do cleanup and memory stay correct for hours? |

## Test suite

The suite runs on Node.js, Bun, and Deno. The
[Runtime Support](https://github.com/shi-rudo/kizuna#-runtime-support) section of the
README lists the versions. CI also checks the public types, installs the packed package
in a new project, and stops a server under load while it uses a PostgreSQL database.

## Property tests

A normal test checks one example. A property test states a rule and checks it against
many generated cases. For Kizuna, a case is a random service graph with a random
sequence of resolutions, scopes, and disposals. The rules include:

- A singleton exists once per root container, and a scoped service once per scope.
- No singleton holds a scoped service.
- A disposal cleans up each value that the container owns once. A dependency closes
  only after the services that use it.

Other property tests change the order in which Promises settle, cleanups finish, and
abort signals fire.

On a pull request, the cases are always the same, so a failure comes from the change
itself. Each night, a workflow checks 20,000 random cases per property test on Node.js
and on Bun. A failure prints the values that repeat it.

## Mutation test

Code coverage shows which lines the tests run, but not whether a test would notice an
error in them. A mutation test measures this. It changes the source code in one small
place, for example `<` to `<=`, and runs the tests. Then it does the same for the next
place. If no test fails, the change survives.

The run fails if a change survives and the repository has no written reason for it. A
usual reason is that the change has no visible effect, or that it changes only the text
of a message. The
[mutation test guide](https://github.com/shi-rudo/kizuna/blob/main/tests/mutation/README.md)
shows the result of the last full run.

## Soak test

A soak test keeps software under load for a long time, to find errors that build up
slowly, such as a memory leak. This test runs the built package. It serves request
scopes, 50 at a time, on one root container that stays open for the whole run and on
others that open and close.

The requests also use the paths where cleanup is difficult:

- factories that fail and that the caller tries again
- cleanup hooks that throw
- abort signals that stop a disposal while a cleanup runs
- root containers that close while scopes are still open
- values that the caller passes to a scope and cleans up itself

### Last result

The run of December 27, 2026, tested
[commit `e775af4`](https://github.com/shi-rudo/kizuna/commit/e775af4be6c5f7040f1a69e1b412ec0527430baf),
a version before 1.0.0, for three hours on each runtime
([workflow run](https://github.com/shi-rudo/kizuna/actions/runs/52116871451)).

| | Node.js 24.22.3 | Bun 1.5.0 |
| --- | --- | --- |
| Requests | 72.6 million | 94.8 million |
| Resources created | 591 million | 773 million |
| Resources never cleaned up by mistake | 0 | 0 |
| Resources cleaned up twice | 0 | 0 |
| Resources closed before a service that uses them | 0 | 0 |
| Scopes that returned a value of another request | 0 | 0 |
| Unexpected errors | 0 | 0 |
| Heap in the first quarter of the run | 6.3 MB | 3.3 MB |
| Heap in the last quarter of the run | 6.3 MB | 3.4 MB |

The heap values are medians after garbage collection.

The table does not count the resources that stayed open after an abort: 38,912 on
Node.js and 80,752 on Bun. An abort tells Kizuna to stop waiting for a cleanup. The
services that this cleanup still uses then stay open, and the `DisposalError` reports
them. Kizuna closes them when the cleanup finishes, but not after the root container
starts its own disposal. Read
[Cleanups after an abort](/kizuna/guides/disposal/#cleanups-after-an-abort).

### Repeat the test

You need Node.js 24 and pnpm. This command runs the test for ten minutes:

```bash
git clone https://github.com/shi-rudo/kizuna.git
cd kizuna
pnpm install
pnpm build
KIZUNA_SOAK_SECONDS=600 pnpm test:soak
```

The test prints its counts as JSON. If a check fails, `failures` names it, and the
command ends with an error.

## What the tests do not show

- **Your services.** The soak test uses small test services. It cannot show whether
  your own cleanup hooks work.
- **Speed.** The numbers above are not a benchmark. No test sets a limit for latency or
  throughput.
- **Security.** These tests are not a security audit.
- **All environments.** The soak test runs on Linux, with Node.js and Bun only. CI does
  not run Kizuna in a browser or on each hosting platform.
- **Freedom from errors.** The tests find many types of errors. They do not prove that
  no error is left.
