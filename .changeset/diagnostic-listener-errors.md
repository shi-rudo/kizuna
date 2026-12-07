---
"@shirudo/kizuna": minor
---

Keep the process alive when the diagnostics listener throws.

- Before, Kizuna threw a listener error again in a microtask. In Node.js and Bun, this uncaught error ended the process, so a failing log transport stopped the application.
- Now Kizuna passes the error and its event to the new optional `diagnostics.onListenerError(error, event)` handler (type `DiagnosticListenerErrorHandler`). The same applies to the rejection of a Promise that the listener returns. Kizuna also discards an error or a rejection of the handler.
- Without the handler, Kizuna discards the error. Before, a listener error was visible as an uncaught error; now it is silent. Set `onListenerError` to keep it observable. The handler runs inside Kizuna calls with the same limits as the listener.
- `build()` rejects an `onListenerError` that is not a function with `InvalidBuildOptionsError` (option `diagnostics.onListenerError`).
