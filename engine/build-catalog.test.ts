// Every value of the catalog must fit its parameter.
import { makeCatalog } from "./build-catalog.ts";

let failed = 0, values = 0;
for (const [name, entry] of Object.entries(makeCatalog())) {
  const parameters = new Map(entry.parameters.map((p) => [p.path, p]));
  const check = (where: string, path: string, v: unknown) => {
    const p = parameters.get(path);
    const ok = p && (p.type === "enum" ? p.values!.includes(v as string) : p.type === "bool" ? typeof v === "boolean" : typeof v === "number" && v >= p.min && v <= p.max && (p.type === "float" || Number.isInteger(v)));
    values++;
    if (!ok) { failed++; console.log(`FAIL ${name}.${where}: ${path} = ${JSON.stringify(v)}`); }
  };
  for (const p of entry.parameters) check("default", p.path, p.default);
  for (const [preset, set] of Object.entries(entry.presets)) for (const [path, v] of Object.entries(set)) check(preset, path, v);
}
console.log(`${failed ? "FAIL" : "PASS"} catalog: ${values} values`);
process.exitCode = failed ? 1 : 0;
