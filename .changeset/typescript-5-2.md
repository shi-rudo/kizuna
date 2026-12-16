---
"@shirudo/kizuna": minor
---

The peer range of TypeScript is now `>=5.2.0`. The declarations use `Symbol.dispose` and `Symbol.asyncDispose`, which TypeScript knows from 5.2 on, so 5.0 and 5.1 could only compile them with `skipLibCheck`. The constructor registration methods also failed the declaration check with `A rest parameter must be of an array type` below TypeScript 5.4; they now check without `skipLibCheck` from 5.2 on, when `lib` includes `esnext`, or `es2022` and `esnext.disposable`. The inferred types do not change.
