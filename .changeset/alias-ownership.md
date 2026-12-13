---
"@shirudo/kizuna": patch
---

Leave the cleanup of a returned dependency to the registration that it came from.

- A factory that returned the value of a dependency, for example `registerScopedFactory('db', ['pool'], (pool) => pool)` or a factory that returns `container.get('pool')`, gave the value two owners. A scope then closed the root singleton when it was disposed, and the root cleaned it up a second time. Two singletons that returned one value cleaned it up twice.
- A cached value that is one of the values its creation resolved is now an alias. The registration that the value came from cleans it up; the alias cleans up nothing. This also covers a borrowed singleton and a service of a multi-registration key. For an `async` factory, the settled value counts.
- A value that a factory gets in another way, for example a module-level object, still belongs to the registration that returns it. Each scope still releases such a value.
