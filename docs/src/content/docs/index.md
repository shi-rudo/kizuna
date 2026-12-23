---
title: Kizuna 絆
description: A dependency injection container for TypeScript and JavaScript.
template: splash
hero:
  tagline: A dependency injection container for TypeScript and JavaScript. The builder infers service keys and values across the registration chain.
  actions:
    - text: Quick Start
      link: /kizuna/quick-start/
      icon: right-arrow
    - text: API reference
      link: /kizuna/reference/api/
      variant: secondary
    - text: GitHub
      link: https://github.com/shi-rudo/kizuna
      icon: external
      variant: minimal
---

- **Typed keys:** TypeScript knows each registered key and the type of its service.
- **One API:** One builder registers constructors, interfaces, and factories.
- **Three lifetimes:** A service is a singleton, scoped, or transient.
- **Checked dependencies:** TypeScript checks the count, the type, and the position of constructor dependencies.
- **Checked graph:** `build()` rejects a missing dependency, a cycle, and a singleton that holds a scoped service.
- **Cleanup:** Kizuna disposes the values that it owns, in dependency order, synchronously or asynchronously.
- **No runtime dependencies.**

New to dependency injection? Read
[Why dependency injection?](/kizuna/concepts/why-dependency-injection/)

[Feature claims and evidence](https://github.com/shi-rudo/kizuna/blob/main/docs/feature-evidence.md)
lists the automated evidence and the exact limit for each claim.
