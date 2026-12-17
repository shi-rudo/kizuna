---
"@shirudo/kizuna": patch
---

Accept fixed keys that end in digits in any form, such as `"handler100"`, `"db00"` or `"version1.0"`. Before, these keys failed compilation. Reject open patterns that have a fixed part after the open part, such as `` `${number}px` ``, `` `cache:${string}:entry` `` or `` `${bigint}n` ``. Before, such a pattern compiled and added keys that were not registered.
