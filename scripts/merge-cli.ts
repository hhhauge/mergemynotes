/**
 * Flett sikkerhetskopier fra kommandolinjen.
 *   npm run merge -- [--base forrige.jwlibrary] ut.jwlibrary primær.jwlibrary annen.jwlibrary ...
 */
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import initSqlJs from "sql.js";
import { readBackup, writeBackup } from "../src/core/archive.ts";
import { mergeBackups } from "../src/core/merge.ts";

const args = process.argv.slice(2);
let basePath: string | undefined;
const bi = args.indexOf("--base");
if (bi >= 0) [, basePath] = args.splice(bi, 2);
const [out, ...inputs] = args;
if (!out || inputs.length === 0) {
  console.error("Bruk: npm run merge -- [--base forrige.jwlibrary] ut.jwlibrary primær.jwlibrary annen.jwlibrary ...");
  process.exit(1);
}
const load = (p: string) => readBackup(new Uint8Array(readFileSync(p)), basename(p));
const t0 = performance.now();
const { backup, report } = await mergeBackups(await initSqlJs(), inputs.map(load), { base: basePath ? load(basePath) : undefined });
writeFileSync(out, writeBackup(backup));
console.log(JSON.stringify(report, null, 2));
console.log(`Skrevet ${out} på ${Math.round(performance.now() - t0)} ms`);
