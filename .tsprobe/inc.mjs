import { writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const run = (tsc, n, register, common) => {
  let s = 'import { ContainerBuilder } from "../dist/index";\ninterface H { h(): void }\n';
  for (let i = 0; i < n; i++) {
    const value = common ? `(): H => ({ h() {} })` : `() => ({ h() {}, p${i}: ${i} })`;
    s += `const m${i} = (b: ContainerBuilder) => b${register ? `.registerSingletonFactory("c${i}", () => ${i})` : ""}.addSingletonFactory("handlers", ${value});\n`;
  }
  s += "const c = new ContainerBuilder()" + Array.from({ length: n }, (_, i) => `\n.include(m${i})`).join("") + '\n.build();\nconst h: H[] = c.getAll("handlers");\n';
  writeFileSync(".tsprobe/p.ts", s);
  try { execFileSync("node", [`node_modules/${tsc}/bin/tsc`, "-p", ".tsprobe/tsconfig.json"], { stdio: "pipe", timeout: 120000 }); return true; } catch { return false; }
};
for (const tsc of ["typescript-5.2", "typescript-5.9", "typescript-6", "typescript"])
  for (const [register, common] of [[false, false], [true, false], [true, true], [false, true]]) {
    let lo = 2, hi = 150;
    while (lo < hi) { const m = Math.ceil((lo + hi) / 2); if (run(tsc, m, register, common)) lo = m; else hi = m - 1; }
    console.log(tsc, register ? "register+add" : "add only", common ? "common type" : "own types", lo);
  }
