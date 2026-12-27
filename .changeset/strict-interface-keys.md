---
"@shirudo/kizuna": patch
---

Require the literal service key when an interface registration uses explicit type arguments. This prevents the provider registry from widening to every string key. An interface token carries the key: `registerSingletonInterface(LoggerToken, ConsoleLogger)` with `const LoggerToken = interfaceToken<ILogger>()('logger')`.
