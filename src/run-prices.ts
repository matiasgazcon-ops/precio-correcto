// Uso: npx tsx src/run-prices.ts [cadena...] [--category=Bebidas] [--max=1000]
// Sin cadenas, recorre las 5. Pensado para correr 2 veces por día (ver .github/workflows/collect.yml).
import { connect, startRun, finishRun } from "./db.js";
import { saveSnapshots, deactivateMissing } from "./save.js";
import { collectVtex } from "./collectors/vtex.js";
import { collectCoto } from "./collectors/coto.js";
import type { ChainId, ListingSnapshot } from "./types.js";

const ALL: ChainId[] = ["disco", "jumbo", "carrefour", "dia", "coto"];
const args = process.argv.slice(2);
const flag = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const chains = (args.filter((a) => !a.startsWith("--")) as ChainId[]).filter((c) => ALL.includes(c));
const category = flag("category");
const max = flag("max") ? Number(flag("max")) : undefined;
const isPartial = Boolean(category || max);

const db = connect();
let failures = 0;

// Las 5 cadenas se recorren a la vez (cada una contra su propio sitio), así la corrida entera dura lo que la más lenta.
async function runChain(chainId: ChainId) {
  const started = new Date();
  const runId = await startRun(db, "prices", chainId);
  try {
    let rows: ListingSnapshot[] =
      chainId === "coto"
        ? await collectCoto({ maxItems: max, searchTerm: category })
        : await collectVtex(chainId, { onlyCategory: category });
    if (max) rows = rows.slice(0, max);
    const changed = await saveSnapshots(db, runId, rows);
    const gone = isPartial ? 0 : await deactivateMissing(db, chainId, started);
    await finishRun(db, runId, rows.length ? "ok" : "failed", rows.length, rows.length ? undefined : "0 productos");
    console.log(`${chainId}: ${rows.length} productos, ${changed} precios nuevos o cambiados, ${gone} dados de baja`);
  } catch (e) {
    failures++;
    await finishRun(db, runId, "failed", 0, String(e));
    console.error(`${chainId}: falló`, e);
  }
}
await Promise.all((chains.length ? chains : ALL).map(runChain));

// Recalcula el catálogo precalculado que lee la web (fotos, ofertas, filtros por atributo).
try {
  await db.query("select refresh_catalog()");
} catch (e) {
  failures++;
  console.error("No se pudo actualizar el catálogo", e);
}
await db.end();
process.exit(failures ? 1 : 0);
