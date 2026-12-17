---
"@shirudo/kizuna": minor
---

`ContainerBuilder` has a new `include(module)` method for builder modules. A module is a function that receives a builder typed with the exact registry that it needs, registers its services, and returns that builder. `include()` runs the module and keeps the registrations above it in the registry type, so `get()` resolves the keys of the module and the keys above it. TypeScript reports a key that the module needs and the builder does not have with a matching type at the `include()` call. A key with multiple registrations that the builder and the module both add to keeps the service types of both as a union. Before, a module typed with an exact registry lost the other keys of the builder from its return type. A module that is generic over its registry still does not compile, and with `include()` it is not needed. A module that is not a function or does not return the builder that it received throws the new `InvalidModuleError` (`INVALID_MODULE`).
