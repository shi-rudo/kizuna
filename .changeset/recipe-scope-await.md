---
"@shirudo/kizuna": patch
---

Fix the Vercel Edge, Next.js server action and TanStack Start recipes. They returned a Promise without `await`, so the scope was disposed while the work still ran. A pooled connection could go back to the pool in the middle of a transaction.
