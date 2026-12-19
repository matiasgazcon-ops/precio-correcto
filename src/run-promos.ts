// Uso: npx tsx src/run-promos.ts — corre 1 vez por día (ver .github/workflows/collect.yml).
// Por ahora lee Dia, que publica sus promos con datos ordenados. Las otras cadenas se suman en la próxima etapa.
import { connect, startRun, finishRun } from "./db.js";
import { collectDiaPromos } from "./promos/dia.js";
import { savePromos } from "./promos/save.js";
import type { BankPromo } from "./promos/types.js";

const SOURCES: Record<string, () => Promise<BankPromo[]>> = {
  dia: collectDiaPromos,
};

const db = connect();
let failures = 0;
for (const [chainId, collect] of Object.entries(SOURCES)) {
  const runId = await startRun(db, "bank_promos", chainId);
  try {
    const promos = await collect();
    const { created, expired } = await savePromos(db, chainId, promos);
    await finishRun(db, runId, "ok", promos.length);
    console.log(`${chainId}: ${promos.length} promos leídas, ${created} nuevas para revisar, ${expired} vencidas`);
  } catch (e) {
    failures++;
    await finishRun(db, runId, "failed", 0, String(e));
    console.error(`${chainId}: falló`, e);
  }
}
await db.end();
process.exit(failures ? 1 : 0);
