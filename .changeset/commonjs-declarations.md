---
"@shirudo/kizuna": patch
---

CommonJS TypeScript projects can import the package with `module: node16` and `node18`, and with `nodenext` before TypeScript 5.8. Before, TypeScript reported TS1479, because the export map had only ES module declarations. The `require` condition now has its own declaration entry, `index.d.cts`. Both entries use the same declarations, so ES module and CommonJS files of one program can exchange containers and tokens.
