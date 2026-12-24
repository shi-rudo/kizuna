---
"@shirudo/kizuna": patch
---

Fix the `scopedStream` recipe for a client that leaves before the response starts. Some server adapters then neither read nor cancel the body, so the scope stayed open and the shutdown timed out. The helper now takes the request `signal`, stops the producer when it aborts, and disposes the scope once. If the signal has already aborted, the helper creates no scope.

The helper also takes `waitUntil`, so that Cloudflare Workers finish the cleanup after the response. It logs an error from the cleanup of the producer after a cancel.

Correct the rule for streaming responses in the README, the guide, and the skill. A `finally` block in a generator does not run after an abort when the generator is sent with `.pipe(res)`, or when it never started. The guide and the skill show an example with `pipeline()`.
