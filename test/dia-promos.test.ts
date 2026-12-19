import { readFileSync } from "node:fs";
import { parseDiaHtml } from "../src/promos/dia.js";

const promos = parseDiaHtml(readFileSync(new URL("./fixtures/dia-promos.html", import.meta.url), "utf8"));
const pct = (n: number | null) => (n == null ? "?" : `${n}%`);
console.log(`${promos.length} promos`);
for (const p of promos) {
  console.log(
    `${pct(p.discountPct).padEnd(4)} | días ${JSON.stringify(p.weekdays)} | ${p.channel.padEnd(6)} | tope ${p.capAmount ?? "-"} ${p.capPeriod ?? ""} | ${p.validFrom ?? "?"}→${p.validTo ?? "?"} | ${p.issuers.join(", ").slice(0, 40)}`,
  );
}
const withPct = promos.filter((p) => p.discountPct != null).length;
console.log(`con % detectado: ${withPct}/${promos.length}`);
if (promos.length < 10) { console.error("FALLO: se esperaban al menos 10 promos"); process.exit(1); }
