import { writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const run = (tsc, n) => {
  let s = 'import { ContainerBuilder } from "../dist/index";\nconst c = new ContainerBuilder()\n';
  for (let i = 0; i < n; i++) s += `.registerSingletonFactory("c${i}", () => ${i}).addSingletonFactory("handlers", () => ${i})\n`;
  s += '.build();\nconst v: number = c.get("c0");\nconst h: number[] = c.getAll("handlers");\n';
  writeFileSync(".tsprobe/p.ts", s);
  try { execFileSync("node", [`node_modules/${tsc}/bin/tsc`, "-p", ".tsprobe/tsconfig.json"], { stdio: "pipe" }); return true; } catch (e) { return false; }
};
for (const tsc of ["typescript-5.2", "typescript-5.9", "typescript"]) {
  let lo = 5, hi = 400;
  while (lo < hi) { const m = Math.ceil((lo + hi) / 2); if (run(tsc, m)) lo = m; else hi = m - 1; }
  console.log(tsc, "pairs that compile:", lo);
}
