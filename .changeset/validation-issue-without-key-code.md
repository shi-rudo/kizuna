---
"@shirudo/kizuna": major
---

Remove the type `InvalidServiceKeyIssue` and the code `INVALID_SERVICE_KEY` from `ValidationIssue`. `validate()` never returned such an issue: the builder throws an `InvalidServiceKeyError` for an invalid key. Remove the case from your `switch` or your table of messages.
