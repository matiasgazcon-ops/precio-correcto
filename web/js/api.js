import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

async function get(path) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    // Si la base no contesta en 20 s, cortamos en vez de dejar la pantalla esperando para siempre.
    signal: AbortSignal.timeout(20000),
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, Prefer: "count=exact" },
  });
  if (!res.ok) throw new Error(`Error ${res.status} al leer datos`);
  const total = Number(res.headers.get("content-range")?.split("/")[1] ?? 0);
  return { rows: await res.json(), total };
}

const enc = encodeURIComponent;
const COLS = "id,ean,name,brand,category,subcategory,image_url,offers,avg_price,min_price,spread_pct,promo_chains,chain_count,updated_at,attributes";
// "catalog" es el catálogo precalculado en la base (se actualiza después de cada relevamiento de precios).
const T = "catalog";

export async function fetchCategories() {
  // La base entrega hasta 1000 filas por pedido: pedimos de a páginas.
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const page = (await get(`catalog_categories?select=category,subcategory,products&order=category,subcategory&offset=${offset}&limit=1000`)).rows;
    rows.push(...page);
    if (page.length < 1000) break;
  }
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.category)) map.set(r.category, []);
    map.get(r.category).push({ name: r.subcategory, count: r.products });
  }
  return [...map.entries()].map(([name, subs]) => ({
    name,
    count: subs.reduce((a, s) => a + s.count, 0),
    subs: subs.filter((s) => s.name).sort((a, b) => b.count - a.count),
  })).sort((a, b) => b.count - a.count);
}

/**
 * Convierte una palabra en un patrón de búsqueda: sin importar tildes ("azucar" encuentra "Azúcar"),
 * "2.25" encuentra "2,25" y la palabra tiene que empezar ahí ("agua" no encuentra "Paraguay").
 */
export function wordPattern(word) {
  let s = word.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  s = s.replace(/(\d)\\\.(\d)|(\d),(\d)/g, (m, a, b, c, d) => (a ?? c) + "[.,]" + (b ?? d));
  s = s.replace(/[aeioun]/g, (ch) => ({ a: "[aá]", e: "[eé]", i: "[ií]", o: "[oó]", u: "[uúü]", n: "[nñ]" })[ch]);
  return (/^[\p{L}\d]/u.test(word) ? "\\m" : "") + s;
}

/** Filtros de la base para que el nombre tenga todas las palabras. */
export function wordFilters(text) {
  const words = (text ?? "").replace(/[*()%"'\\\-/]/g, " ").split(/\s+/).map((w) => w.replace(/^[.,]+|[.,]+$/g, "")).filter(Boolean);
  return words.slice(0, 6).map((w) => `name=imatch.${enc(wordPattern(w))}`);
}

export async function fetchProducts({ category, subcategory, search, attrs = {}, page = 0, pageSize = 36 }) {
  const f = [`select=${COLS}`];
  if (category) f.push(`category=eq.${enc(category)}`);
  if (subcategory) f.push(`subcategory=eq.${enc(subcategory)}`);
  // Cada palabra tiene que aparecer en el nombre, en cualquier orden y sin importar tildes.
  for (const f2 of wordFilters(search)) f.push(f2);
  // Atributos elegidos: el producto tiene que tenerlos todos (ej. {"envase":"Botella","variantes":["Con Gas"]}).
  if (Object.keys(attrs).length) {
    const want = Object.fromEntries(Object.entries(attrs).map(([k, v]) => [k, k === "variantes" ? [v] : v]));
    f.push(`attributes=cs.${enc(JSON.stringify(want))}`);
  }
  f.push("order=chain_count.desc,name.asc", `offset=${page * pageSize}`, `limit=${pageSize}`);
  return get(`${T}?${f.join("&")}`);
}

/** Candidatos para un renglón de la lista (ej. "agua"): hasta 400, los que están en más cadenas primero. */
export async function fetchCandidates(text) {
  const f = wordFilters(text);
  if (!f.length) return [];
  return (await get(`${T}?select=${COLS}&${f.join("&")}&order=chain_count.desc,name.asc&limit=400`)).rows;
}

/** Productos puntuales (para actualizar los precios del carrito guardado). */
export async function fetchByIds(ids) {
  const clean = ids.filter((id) => /^[\w-]+$/.test(id)).slice(0, 200);
  if (!clean.length) return [];
  return (await get(`${T}?select=${COLS}&id=in.(${clean.join(",")})`)).rows;
}

/** Fecha de hoy en la hora local del usuario (toISOString daría la de Londres: después de las 21 h sería "mañana"). */
const localDate = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

export async function fetchBankPromos() {
  const today = localDate();
  const { rows } = await get(
    `bank_promotions?select=id,chain_id,issuers,networks,card_types,weekdays,channel,discount_pct,cap_amount,cap_period,min_purchase,valid_from,valid_to,raw_text` +
    `&kind=eq.discount&audience=eq.general&and=(or(valid_to.is.null,valid_to.gte.${today}),or(valid_from.is.null,valid_from.lte.${today}))`);
  return rows;
}

/** Candidatos para "Mejores ofertas": productos con mucha diferencia de precio y productos con promo de tienda. */
export async function fetchDealCandidates() {
  const [low, promo] = await Promise.all([
    get(`${T}?select=${COLS}&chain_count=gte.3&spread_pct=gte.12&spread_pct=lte.60&order=spread_pct.desc&limit=120`),
    get(`${T}?select=${COLS}&promo_chains=gte.1&chain_count=gte.2&order=promo_chains.desc,chain_count.desc&limit=300`),
  ]);
  return { low: low.rows, promo: promo.rows };
}

/** Valores de cada atributo en una categoría, con cuántos productos tiene cada uno (para los filtros). */
export const FACET_KEYS = [["tipo", "Tipo"], ["marca", "Marca"], ["contenido", "Contenido"], ["envase", "Envase"], ["variantes", "Variedad"], ["talle", "Talle"], ["color", "Color"]];
export async function fetchFacets({ category, subcategory }) {
  const f = ["select=key,value,products", `category=eq.${enc(category)}`, "order=products.desc", "limit=1000"];
  if (subcategory) f.push(`subcategory=eq.${enc(subcategory)}`);
  const { rows } = await get(`catalog_facets?${f.join("&")}`);
  const byKey = {};
  for (const r of rows) {
    const m = (byKey[r.key] ??= new Map());
    m.set(r.value, (m.get(r.value) ?? 0) + r.products);
  }
  return FACET_KEYS.map(([key, label]) => ({
    key, label,
    values: [...(byKey[key] ?? new Map())].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count),
  })).filter((g) => g.values.length > 1);
}
