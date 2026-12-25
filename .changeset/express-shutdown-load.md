---
"@shirudo/kizuna": patch
---

Correct the shutdown recipe for Express in the README, the guide, and the skill. Under constant load, clients sent new requests on connections that were already open. The shutdown then waited until its deadline, ended with code 1, and did not dispose the root container. The recipe now sends `Connection: close` from the signal on. If you copied the recipe, add the `prependListener()` call before `server.close()`. The Fastify and NestJS recipes do not have this problem. The code of the package does not change.
