---
"@shirudo/kizuna": minor
---

Throw `DisposalInProgressError` when `dispose()` runs while `disposeAsync()` still cleans up.

- Before, such a `dispose()` call returned without an error. The caller could assume that all cleanup had finished, although `disposeAsync()` still ran.
- Now it throws the new `DisposalInProgressError` (code `DISPOSAL_IN_PROGRESS`). Await the running `disposeAsync()` call instead.
- A cleanup hook that calls `dispose()` before its first `await` gets no error. A `dispose()` call after the disposal settled stays a no-op.
