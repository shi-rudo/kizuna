---
"@shirudo/kizuna": minor
---

Report a registration without a factory function with the new `InvalidRegistrationError` (code `INVALID_REGISTRATION`, field `serviceKey`).

- Before, a factory registration without a factory, or with a factory that is not a function, threw a plain `Error` without a code. A key array followed by more than its factory threw a plain `TypeError`. A constructor registration without a class was accepted and failed only at resolution.
- Each of these cases now throws `InvalidRegistrationError` at registration. It extends `TypeError`. TypeScript rejects these calls already; the check protects JavaScript callers and unsafe casts.
- An invalid or repeated key is still reported first, with `InvalidServiceKeyError` or `RegistrationConflictError`.
