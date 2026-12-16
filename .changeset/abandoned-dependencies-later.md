---
"@shirudo/kizuna": patch
---

Clean up what an aborted disposal leaves behind once it can run. After an abort, `disposeAsync({ signal })` still reports the services that it did not clean up as failures and does not wait for them. Before, the services below a consumer cleanup that it gave up on, and every cleanup that still waited for a slot of `maxAsyncDisposalConcurrency`, stayed open for good, so a request deadline on a scope disposal leaked a pooled connection each time. Now Kizuna starts them in the background, once their consumers settled or a slot frees, in dependency order and within the limit, and reports a failure as `UNAWAITED_CLEANUP_FAILED`. In a scope, these late cleanups do not start once the root started its disposal.
