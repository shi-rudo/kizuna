---
"@shirudo/kizuna": patch
---

Kizuna calls `diagnostics.listener` and `diagnostics.onListenerError` as methods of the options object. A class instance, or an object literal whose methods use `this`, now receives its events. Before, each call failed because `this` was `undefined`, and the events were lost.
