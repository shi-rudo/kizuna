---
"@shirudo/kizuna": patch
---

Documentation: four README examples are corrected. The compile-time example registers the `Logger` that it needs, the environment example has the `smtp` setting that it reads, the `tsconfig.json` example works with TypeScript 7 and includes the `lib` entries that the types of Kizuna need, and the worker example names the `DataCloneError` that `postMessage()` throws for a container. Long sentences in the README are split into shorter ones, with the same meaning. The README and the skill no longer recommend a singleton for database clients in edge runtimes: Cloudflare Workers rejects an I/O object of another request, so register the client as scoped. Both also say that Vercel deprecated standalone Edge functions.
