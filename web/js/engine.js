// Motor de recomendación: calcula cuánto sale el carrito en cada cadena,
// aplicando promos de tienda (2x1, 2da al 70%, 25%Dto) y la mejor promo bancaria del usuario.
import { CHAINS } from "./config.js";

/** Precio total de `qty` unidades con la promo de tienda, si la entendemos. */
export function priceWithStorePromo(unit, qty, promoText) {
  const full = unit * qty;
  if (!promoText) return { total: full, applied: null };
  let best = { total: full, applied: null };
  for (const raw of promoText.split("|").map((s) => s.trim())) {
    if (/^hasta/i.test(raw)) continue; // "Hasta 2do al 70%": no sabemos el % exacto de cada producto
    let total = null, m;
    if ((m = raw.match(/^(\d+)\s*x\s*(\d+)$/i))) {
      const n = +m[1], pay = +m[2];
      total = (Math.floor(qty / n) * pay + (qty % n)) * unit;
    } else if ((m = raw.match(/(\d+)\s*%\s*(?:2da|2do|segunda)|(?:2da|2do|segunda)[^\d]*(\d+)\s*%/i))) {
      const pct = +(m[1] ?? m[2]) / 100;
      total = full - Math.floor(qty / 2) * unit * pct;
    } else if ((m = raw.match(/^(\d+)\s*%\s*(?:dto|off|desc)?\.?$/i))) {
      total = full * (1 - +m[1] / 100);
    }
    if (total != null && total < best.total) best = { total, applied: raw };
  }
  return best;
}

const norm = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** ¿La promo aplica a alguno de los medios de pago que el usuario marcó? */
function matchesUser(promo, userMethods) {
  const promoNames = [...promo.issuers, ...promo.networks].map(norm);
  if (!promoNames.length) return true; // promo para cualquier medio de pago
  return userMethods.some((u) => {
    const n = norm(u);
    return promoNames.some((p) => p.includes(n) || n.includes(p) || (n === "mastercard" && p.includes("master")));
  });
}

/** Mejor promo bancaria para un monto, una cadena y un día de la semana (0 = domingo). */
export function bestBankPromo(promos, chainId, amount, userMethods, weekday) {
  let best = null;
  for (const p of promos) {
    if (p.chain_id !== chainId || !p.discount_pct) continue;
    if (p.weekdays.length && !p.weekdays.includes(weekday)) continue;
    if (p.min_purchase && amount < p.min_purchase) continue;
    if (!matchesUser(p, userMethods)) continue;
    let saving = (amount * p.discount_pct) / 100;
    if (p.cap_amount) saving = Math.min(saving, p.cap_amount);
    if (!best || saving > best.saving) best = { promo: p, saving };
  }
  return best;
}

/**
 * cart: [{ product, qty }]. Devuelve una fila por cadena, ordenadas de más barata a más cara.
 * Los productos que una cadena no tiene se valúan al precio promedio (habría que comprarlos en otro lado)
 * para comparar carritos completos de forma justa.
 */
export function recommend(cart, bankPromos, userMethods, weekday = new Date().getDay()) {
  const rows = CHAINS.map((chain) => {
    let subtotal = 0, storeSavings = 0, missingValue = 0;
    const missing = [], lines = [];
    for (const { product, qty } of cart) {
      const offer = product.offers[chain.id];
      if (!offer) {
        missing.push(product);
        missingValue += product.avg_price * qty;
        continue;
      }
      const { total, applied } = priceWithStorePromo(offer.price, qty, offer.promo);
      subtotal += total;
      storeSavings += offer.price * qty - total;
      lines.push({ product, qty, total, applied });
    }
    const bank = bestBankPromo(bankPromos, chain.id, subtotal, userMethods, weekday);
    const total = subtotal - (bank?.saving ?? 0);
    // Mejor día de la semana para esta cadena con los medios de pago del usuario
    let bestDay = null;
    for (let d = 0; d < 7; d++) {
      const b = bestBankPromo(bankPromos, chain.id, subtotal, userMethods, d);
      if (b && (!bestDay || b.saving > bestDay.saving)) bestDay = { day: d, saving: b.saving, promo: b.promo };
    }
    return { chain, subtotal, storeSavings, bank, total, missing, missingValue, lines, bestDay, comparable: total + missingValue };
  });
  return rows.sort((a, b) => a.comparable - b.comparable);
}

export const DAY_NAMES = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

/** Precio de 1 unidad con la promo de tienda que aplica a una sola unidad (ej. "25%Dto"). Sirve para colorear tarjetas. */
export const unitPrice = (offer) => priceWithStorePromo(offer.price, 1, offer.promo).total;

/** Limpia el texto de promo de la tienda: saca códigos internos (ej. "V_T:008…", "jumbo_2x1750") y los "Hasta…". */
export function promoLabels(promoText) {
  if (!promoText) return [];
  return promoText.split("|").map((s) => s.trim())
    .filter((t) => t && !/^hasta/i.test(t) && !/^[a-z]+_|V_T:/i.test(t) && t.length <= 40);
}

/**
 * Mejor promo de tienda de un producto: la cadena y el % real de ahorro comprando las unidades que pide la promo
 * (2 para "2x1" o "2da al 70%", 1 para "25%Dto").
 */
export function bestStoreDeal(product) {
  let best = null;
  for (const [chainId, offer] of Object.entries(product.offers)) {
    for (const label of promoLabels(offer.promo)) {
      const m = label.match(/^(\d+)\s*x\s*\d+$/i);
      const qty = m ? +m[1] : /2da|2do|segunda/i.test(label) ? 2 : 1;
      const { total, applied } = priceWithStorePromo(offer.price, qty, label);
      if (!applied) continue;
      const pct = (1 - total / (offer.price * qty)) * 100;
      if (!best || pct > best.pct) best = { chainId, label, pct, qty, unit: total / qty, price: offer.price };
    }
  }
  return best;
}

/**
 * Precio muy bajo: la cadena más barata frente al promedio de las demás.
 * Descarta casos donde el más barato es menos de la mitad del segundo (suele ser una unidad suelta vs. un pack con el mismo código).
 */
export function lowPriceDeal(product) {
  const list = Object.entries(product.offers).map(([chainId, o]) => ({ chainId, price: o.price })).sort((a, b) => a.price - b.price);
  if (list.length < 2) return null;
  const [min, second] = list;
  if (min.price < second.price * 0.5) return null;
  // Si una cadena cobra más del triple que otra, casi seguro no es el mismo producto: algunas cadenas
  // reusan códigos de barras (ej. un yogur y un taladro con el mismo EAN). No lo mostramos como oferta.
  if (list[list.length - 1].price > min.price * 3) return null;
  const others = list.slice(1).reduce((a, o) => a + o.price, 0) / (list.length - 1);
  const pct = (1 - min.price / others) * 100;
  return { chainId: min.chainId, price: min.price, othersAvg: others, pct };
}
