---
"@shirudo/kizuna": patch
---

A class whose constructor has a `readonly` rest parameter, such as `constructor(...loggers: readonly Logger[])`, can be registered. It failed to type-check before.
