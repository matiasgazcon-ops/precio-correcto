// Disco, Jumbo, Carrefour y Dia usan la plataforma VTEX, que expone un buscador público de catálogo.
import { getJson, fetchJson } from "../http.js";
import type { ChainId, ListingSnapshot } from "../types.js";

export const VTEX_HOSTS: Record<Exclude<ChainId, "coto">, string> = {
  disco: "www.disco.com.ar",
  jumbo: "www.jumbo.com.ar",
  carrefour: "www.carrefour.com.ar",
  dia: "diaonline.supermercadosdia.com.ar",
};

const PAGE = 50; // máximo que acepta VTEX por página
const SEARCH_CAP = 2500; // VTEX no deja paginar más allá de este número por consulta
const CONCURRENCY = 6; // pedidos en paralelo por cadena (como 6 cajas abiertas en vez de 1)

/** Limita cuántas tareas corren a la vez. */
function limiter(max: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  return async <T>(fn: () => Promise<T>): Promise<T> => {
    if (active >= max) await new Promise<void>((r) => queue.push(r));
    active++;
    try { return await fn(); } finally { active--; queue.shift()?.(); }
  };
}

interface Category { id: number; name: string; url: string; children: Category[] }

interface VtexProduct {
  productId: string;
  productName: string;
  brand: string;
  link: string;
  categories: string[];
  clusterHighlights?: Record<string, string>;
  items: {
    itemId: string;
    ean?: string;
    images?: { imageUrl: string }[];
    sellers: { commertialOffer: { Price: number; ListPrice: number; PriceWithoutDiscount: number; AvailableQuantity: number } }[];
  }[];
}

/** Etiquetas de colección que parecen promociones ("2do al 70%", "3x2", "35% off"). */
function promoFromHighlights(h: Record<string, string> | undefined): string | null {
  const promos = Object.values(h ?? {}).filter((t) => /\d+\s*%|\d\s*x\s*\d|2do|segunda/i.test(t));
  return promos.length ? [...new Set(promos)].join(" | ") : null;
}

function toSnapshots(chainId: ChainId, p: VtexProduct): ListingSnapshot[] {
  const out: ListingSnapshot[] = [];
  for (const item of p.items ?? []) {
    const offer = item.sellers?.[0]?.commertialOffer; // algunos productos vienen sin vendedores
    if (!offer || !offer.AvailableQuantity || !offer.Price) continue;
    // Algunas cadenas cargan precios de lista absurdos (ej. 100 veces el precio): solo lo usamos si es razonable.
    const list = offer.ListPrice > offer.Price && offer.ListPrice < offer.Price * 5 ? offer.ListPrice : null;
    out.push({
      chainId,
      chainSku: item.itemId,
      name: p.productName,
      brand: p.brand || null,
      ean: item.ean?.trim() || null,
      url: p.link,
      imageUrl: item.images?.[0]?.imageUrl ?? null,
      chainCategory: p.categories?.[0] ?? null,
      price: offer.Price,
      listPrice: list,
      promoText: promoFromHighlights(p.clusterHighlights),
    });
  }
  return out;
}

async function searchPage(host: string, path: string, from: number) {
  const url = `https://${host}/api/catalog_system/pub/products/search/${path}?_from=${from}&_to=${from + PAGE - 1}`;
  const res = await fetchJson<VtexProduct[]>(url);
  if (!res) return { products: [] as VtexProduct[], total: 0 };
  const total = Number(res.headers.get("resources")?.split("/")[1] ?? 0);
  return { products: res.data, total };
}

/**
 * Recorre una categoría. Si tiene más productos de los que VTEX deja paginar,
 * baja a sus subcategorías (como abrir cajones más chicos dentro de un mueble).
 */
async function crawlCategory(
  chainId: ChainId, host: string, cat: Category, seen: Set<string>, out: ListingSnapshot[],
  limit: ReturnType<typeof limiter>,
): Promise<void> {
  const path = new URL(cat.url).pathname.replace(/^\//, "");
  const first = await limit(() => searchPage(host, path, 0));
  if (first.total > SEARCH_CAP && cat.children.length) {
    await Promise.all(cat.children.map((child) => crawlCategory(chainId, host, child, seen, out, limit)));
    return;
  }
  const add = (ps: VtexProduct[]) => {
    for (const p of ps) for (const s of toSnapshots(chainId, p)) {
      if (seen.has(s.chainSku)) continue;
      seen.add(s.chainSku);
      out.push(s);
    }
  };
  add(first.products);
  const offsets: number[] = [];
  for (let from = PAGE; from < Math.min(first.total, SEARCH_CAP); from += PAGE) offsets.push(from);
  await Promise.all(offsets.map((from) => limit(async () => add((await searchPage(host, path, from)).products))));
}

export async function collectVtex(chainId: Exclude<ChainId, "coto">, opts: { onlyCategory?: string } = {}) {
  const host = VTEX_HOSTS[chainId];
  const tree = await getJson<Category[]>(`https://${host}/api/catalog_system/pub/category/tree/4`);
  if (!tree) throw new Error(`No se pudo leer el árbol de categorías de ${chainId}`);
  const roots = opts.onlyCategory
    ? tree.filter((c) => c.name.toLowerCase() === opts.onlyCategory!.toLowerCase())
    : tree;
  const seen = new Set<string>();
  const out: ListingSnapshot[] = [];
  const limit = limiter(CONCURRENCY);
  await Promise.all(roots.map((cat) => crawlCategory(chainId, host, cat, seen, out, limit)));
  return out;
}
