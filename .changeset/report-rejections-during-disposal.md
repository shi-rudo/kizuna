---
"@shirudo/kizuna": patch
---

`disposeAsync()` reports every rejection of a stored Promise that arrives after the disposal started. Before, a Promise that rejected while its cleanup still waited for a consumer or for a free slot of `maxAsyncDisposalConcurrency` left the cache, and its rejection was missing from the `DisposalError`. An alias that returns the stored Promise of another registration leaves that rejection to its owner, so the `DisposalError` reports it once.
