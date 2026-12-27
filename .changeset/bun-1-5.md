---
"@shirudo/kizuna": patch
---

Test Kizuna on Bun `1.5.0` in CI, on Linux amd64 and Linux arm64. The README names the version.

- The code under test runs on Bun.
- The job also runs the built package: a container lifecycle with scopes and async cleanup hooks, the validation errors, and the ESM and CommonJS paths.
