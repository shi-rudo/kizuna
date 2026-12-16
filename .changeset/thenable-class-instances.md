---
"@shirudo/kizuna": patch
---

Return an instance of a registered class as it is, also when the class has a `then` method. Before, `registerSingleton()`, `registerScoped()`, `addSingleton()`, `addScoped()` and the interface form treated such an instance, for example a lazy query, as a Promise: `get()` returned a Promise instead of the instance that the type promises, and Kizuna called `then`, which ran the query. An instance of a registered class is now a plain value everywhere in Kizuna, also in another copy of the package. A constructor that returns a Promise, and a class that extends `Promise`, keep the Promise handling.
