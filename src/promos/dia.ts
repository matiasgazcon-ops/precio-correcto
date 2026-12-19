// Dia publica sus promos bancarias como "tarjetas" con datos ordenados dentro del HTML de la página.
import { fetchWithRetry } from "../http.js";
import { parseAudience, parseKind, parseCap, parseCardTypes, parseDiscountPct, parseMinPurchase, parseNetworks, parseStackable, parseValidity } from "./parse.js";
import type { BankPromo } from "./types.js";

export const DIA_PROMOS_URL = "https://diaonline.supermercadosdia.com.ar/medios-de-pago-y-promociones";

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;

interface DiaCard {
  daysToShow?: Record<string, boolean>;
  availableOn?: { online?: boolean; store?: boolean };
  associatedBanks?: { __editorItemTitle?: string }[];
  terms?: string;
}

/** Recorta un valor JSON completo ({...} o [...]) empezando en `start`, respetando strings. */
function sliceJson(s: string, start: number): string | null {
  let depth = 0, inStr = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) { if (c === "\\") i++; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === "{" || c === "[") depth++;
    else if ((c === "}" || c === "]") && --depth === 0) return s.slice(start, i + 1);
  }
  return null;
}

/** Todas las tarjetas de promos: viven en arreglos "cards":[...] dentro del estado de la página. */
function findCards(html: string): DiaCard[] {
  const cards: DiaCard[] = [];
  const key = '"cards":[';
  for (let idx = html.indexOf(key); idx !== -1; idx = html.indexOf(key, idx + 1)) {
    const raw = sliceJson(html, idx + key.length - 1);
    if (!raw) continue;
    try { cards.push(...(JSON.parse(raw) as DiaCard[])); } catch { /* bloque que no es JSON válido */ }
  }
  return cards;
}

export function parseDiaHtml(html: string): BankPromo[] {
  const out: BankPromo[] = [];
  const seen = new Set<string>();
  for (const card of findCards(html)) {
    if ((card as { active?: boolean }).active === false) continue;
    const terms = card.terms?.trim();
    if (!terms || seen.has(terms)) continue;
    seen.add(terms);

    const days = card.daysToShow ?? {};
    const weekdays = DAYS.flatMap((d, i) => (days[d] ? [i] : []));
    const on = card.availableOn ?? {};
    const cap = parseCap(terms);
    const validity = parseValidity(terms);
    out.push({
      chainId: "dia",
      sourceUrl: DIA_PROMOS_URL,
      rawText: terms,
      title: null,
      kind: parseKind(terms),
      audience: parseAudience(terms),
      issuers: (card.associatedBanks ?? []).map((b) => b.__editorItemTitle?.trim()).filter((x): x is string => Boolean(x))
        .filter((x, i, a) => a.indexOf(x) === i),
      networks: parseNetworks(terms),
      cardTypes: parseCardTypes(terms),
      weekdays: weekdays.length === 7 ? [] : weekdays,
      channel: on.online && !on.store ? "online" : on.store && !on.online ? "store" : "any",
      discountPct: parseDiscountPct(terms),
      capAmount: cap.amount,
      capPeriod: cap.period,
      minPurchase: parseMinPurchase(terms),
      stackable: parseStackable(terms),
      validFrom: validity.from,
      validTo: validity.to,
      extractedBy: "structured+regex",
    });
  }
  return out;
}

export async function collectDiaPromos(): Promise<BankPromo[]> {
  const res = await fetchWithRetry(DIA_PROMOS_URL);
  if (!res) throw new Error("No se pudo leer la página de promos de Dia");
  return parseDiaHtml(await res.text());
}
