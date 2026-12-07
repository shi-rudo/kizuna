---
"@shirudo/kizuna": patch
---

Test Kizuna on Bun `1.4.4` in CI.

- A CI job runs the test suite on Bun `1.4.4`, on Linux amd64 and Linux arm64. The code under test runs on Bun.
- The job also runs the built package on Bun: a container lifecycle with scopes and async cleanup hooks, the validation errors, and the ESM and CommonJS paths.
- The README and the feature evidence matrix list Bun `1.4.4` as a tested runtime. A test keeps the documented version and the CI version in sync.
