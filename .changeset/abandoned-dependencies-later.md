---
"@shirudo/kizuna": patch
---

Clean up the dependencies of an abandoned consumer once it finishes. After an abort, `disposeAsync({ signal })` still does not start the cleanup of services below a consumer cleanup that it stopped waiting for, and still reports them as failures. Before, these services stayed open for good, so a request deadline on a scope disposal leaked a pooled connection each time. Now Kizuna cleans them up in the background once that consumer cleanup settles, in dependency order and within `maxAsyncDisposalConcurrency`, and reports a failure as `UNAWAITED_CLEANUP_FAILED`.
