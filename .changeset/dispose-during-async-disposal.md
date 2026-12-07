---
"@shirudo/kizuna": major
---

Throw `DisposalInProgressError` when `dispose()` runs while `disposeAsync()` still cleans up.

- Before, such a `dispose()` call returned without an error. The caller could assume that all cleanup had finished, although `disposeAsync()` still ran.
- Now it throws the new `DisposalInProgressError` (code `DISPOSAL_IN_PROGRESS`). Await the running `disposeAsync()` call instead.
- A cleanup hook that calls `dispose()` before its first `await` gets no error. After that `await`, the call now fails the disposal: `disposeAsync()` rejects with a `DisposalError` that contains this error. Before, the call did nothing. A cleanup hook of the same container needs no disposal call.
- A `dispose()` call after the cleanup finished stays a no-op, also from a diagnostics listener for `CONTAINER_DISPOSED`.
