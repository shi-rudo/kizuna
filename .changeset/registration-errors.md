---
"@shirudo/kizuna": minor
---

Report a registration without a factory function with the new `InvalidRegistrationError` (code `INVALID_REGISTRATION`, field `key`).

- A factory registration whose factory is missing or is not a function threw a plain `Error` without a code. A key array followed by more than its factory threw a plain `TypeError`.
- Each of these cases now throws `InvalidRegistrationError` at registration. It extends `TypeError`. TypeScript rejects these calls already; the check protects JavaScript callers and unsafe casts.
