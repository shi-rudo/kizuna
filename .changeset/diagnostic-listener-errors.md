---
"@shirudo/kizuna": minor
---

Keep the process alive when the diagnostics listener throws.

- Before, Kizuna threw a listener error again in a microtask. In Node.js and Bun, this uncaught error ended the process, so a failing log transport stopped the application.
- Now Kizuna passes the error and its event to the new optional `diagnostics.onListenerError(error, event)` handler (type `DiagnosticListenerErrorHandler`). Without the handler, Kizuna discards the error. Kizuna also discards an error that the handler throws.
- `build()` rejects an `onListenerError` that is not a function with `InvalidBuildOptionsError` (option `diagnostics.onListenerError`).
