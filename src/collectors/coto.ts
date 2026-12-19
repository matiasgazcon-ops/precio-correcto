// Coto usa Oracle Endeca. Agregando format=json a cualquier listado devuelve los datos crudos.
import { getJson, sleep } from "../http.js";
import type { ListingSnapshot } from "../types.js";

const HOST = "www.coto.com.ar";
const PAGE = 500;
const DELAY_MS = 500;

type Attrs = Record<string, string[] | undefined>;
interface Rec { attributes: Attrs; records?: Rec[] }

function findRecords(node: unknown, acc: Rec[] = []): Rec[] {
  if (Array.isArray(node)) node.forEach((n) => findRecords(n, acc));
  else if (node && typeof node === "object") {
    const o = node as Record<string, unknown>;
    if (Array.isArray(o.records) && o["@type"] === "Category_ResultsList") acc.push(...(o.records as Rec[]));
    else Object.values(o).forEach((v) => findRecords(v, acc));
  }
  return acc;
}

function findTotal(node: unknown): number {
  if (Array.isArray(node)) { for (const n of node) { const t = findTotal(n); if (t) return t; } }
  else if (node && typeof node === "object") {
    const o = node as Record<string, unknown>;
    if (typeof o.totalNumRecs === "number" && o["@type"] === "Category_ResultsList") return o.totalNumRecs;
    for (const v of Object.values(o)) { const t = findTotal(v); if (t) return t; }
  }
  return 0;
}

const first = (a: Attrs, k: string) => a[k]?.[0] ?? null;

function parseJsonList(s: string | null): { textoDescuento?: string }[] {
  if (!s) return [];
  try { return JSON.parse(s); } catch { return []; }
}

function toSnapshot(rec: Rec): ListingSnapshot | null {
  const a = (rec.records?.[0] ?? rec).attributes;
  const sku = first(a, "sku.repositoryId");
  const price = Number(first(a, "sku.activePrice"));
  if (!sku || !price) return null;
  const promos = parseJsonList(first(a, "product.dtoDescuentos"))
    .map((d) => d.textoDescuento?.trim())
    .filter(Boolean);
  const name = first(a, "product.displayName") ?? first(a, "sku.displayName") ?? "";
  const path = (a["allAncestors.displayName"] ?? []).filter((x) => x !== "CotoDigital");
  return {
    chainId: "coto",
    chainSku: sku,
    name,
    brand: first(a, "product.brand"),
    ean: first(a, "product.eanPrincipal"),
    url: `https://${HOST}/sitios/cdigi/productos/${sku.replace("sku", "")}`,
    imageUrl: first(a, "product.largeImage.url"),
    chainCategory: path.length ? "/" + path.join("/") + "/" : null,
    price,
    listPrice: null,
    promoText: promos.length ? [...new Set(promos)].join(" | ") : null,
  };
}

export async function collectCoto(opts: { searchTerm?: string; maxItems?: number } = {}) {
  const out: ListingSnapshot[] = [];
  const seen = new Set<string>();
  let total = Infinity;
  for (let offset = 0; offset < total && offset < (opts.maxItems ?? Infinity); offset += PAGE) {
    const q = new URLSearchParams({ No: String(offset), Nrpp: String(PAGE), format: "json" });
    if (opts.searchTerm) q.set("Ntt", opts.searchTerm);
    const data = await getJson<unknown>(`https://${HOST}/sitios/cdigi/categoria?${q}`);
    if (!data) break;
    if (total === Infinity) total = findTotal(data);
    const recs = findRecords(data);
    if (!recs.length) break;
    for (const r of recs) {
      const s = toSnapshot(r);
      if (s && !seen.has(s.chainSku)) { seen.add(s.chainSku); out.push(s); }
    }
    await sleep(DELAY_MS);
  }
  return out;
}
