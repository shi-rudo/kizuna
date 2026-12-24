---
"@shirudo/kizuna": patch
---

Document two limits of constructor types. For a generic class, only the last constructor overload is visible, unless you pass the class with a type argument, such as `Repository<User>`. TypeScript 5.2 does not check the key positions of a constructor with a rest element before a fixed one.
