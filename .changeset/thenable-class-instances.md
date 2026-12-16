---
"@shirudo/kizuna": patch
---

Return an instance of a registered class as it is, also when the class has a `then` method. Before, `registerSingleton()`, `registerScoped()` and the interface form treated such an instance, for example a lazy query, as a Promise: `get()` returned a Promise instead of the instance that the type promises, and Kizuna called `then`, which ran the query. An instance that a registered class creates with `new` is now a plain value everywhere in Kizuna.
