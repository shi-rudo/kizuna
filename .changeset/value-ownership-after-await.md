---
"@shirudo/kizuna": patch
---

Leave a value that another service of the container holds to that service, also when a factory returns it after an `await`.

- Before, a singleton or scoped factory that looked up another registration's value after an `await` and returned it became an owner of that value. A request scope then closed a shared singleton, and the root closed it again at shutdown.
- Kizuna now compares the returned value, and the settled value of an `async` factory, with the values that the singleton, scoped, and borrowed services of the resolving container hold. A scope also compares it with the values that its root holds. Such a value is an alias, and only its owner cleans it up.
- A value that the container does not hold yet still belongs to the registration that returns it. Within one container, the first registration that returns it owns it.
