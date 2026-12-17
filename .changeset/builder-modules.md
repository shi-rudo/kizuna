---
"@shirudo/kizuna": minor
---

`ContainerBuilder` has a new `include(module)` method for builder modules. A module is a function that receives a builder typed with the exact registry that it needs, registers its services, and returns that builder. `include()` runs the module and keeps the registrations above it in the registry type, so `get()` resolves the keys of the module and the keys above it. TypeScript reports a key that the module needs and the builder does not have with a matching type at the `include()` call. Before, a module typed with an exact registry lost the other keys of the builder from its return type, and a module generic over its registry did not compile. A module that is not a function or does not return the builder that it received throws the new `InvalidModuleError` (`INVALID_MODULE`).
