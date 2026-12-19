// Extrae datos clave del texto legal de una promo con reglas simples.
// Es un primer filtro: lo que no se pueda leer con seguridad queda vacío y se completa en la revisión manual
// (o más adelante con un modelo de IA).

const num = (s: string) => Number(s.replace(/\./g, "").replace(",", "."));

export function parseDiscountPct(t: string): number | null {
  const m = t.match(/(\d{1,2})\s*%\s*(?:\([^)]*\)\s*)?(?:DE\s+)?(?:REINTEGRO|DESCUENTO|BONIFICACI[ÓO]N|AHORRO)/i)
    ?? t.match(/(?:REINTEGRO|DESCUENTO|BONIFICACI[ÓO]N)\s+DEL?\s+(\d{1,2})\s*%/i)
    ?? t.match(/CONSISTE\s+EN\s+(?:UN\s+)?(\d{1,2})\s*%/i);
  return m ? Number(m[1]) : null;
}

export function parseCap(t: string): { amount: number | null; period: "purchase" | "day" | "week" | "month" | null } {
  if (/SIN\s+TOPE/i.test(t)) return { amount: null, period: null };
  const m = t.match(/TOPE[^$]{0,60}\$\s?([\d.]+(?:,\d+)?)([^.]{0,80})/i);
  if (!m) return { amount: null, period: null };
  const tail = m[2].toUpperCase();
  const period = /TRANSACCI|COMPRA|TICKET/.test(tail) ? "purchase"
    : /SEMANA/.test(tail) ? "week"
    : /MES|MENSUAL/.test(tail) ? "month"
    : /D[ÍI]A/.test(tail) ? "day" : null;
  return { amount: num(m[1]), period };
}

export function parseMinPurchase(t: string): number | null {
  const m = t.match(/COMPRA(?:S)?\s+M[ÍI]NIMA[^$]{0,20}\$\s?([\d.]+(?:,\d+)?)/i);
  return m ? num(m[1]) : null;
}

export function parseStackable(t: string): boolean | null {
  if (/NO\s+(?:ES\s+)?ACUMULABLE/i.test(t)) return false;
  if (/ACUMULABLE/i.test(t)) return true;
  return null;
}

const MONTHS: Record<string, number> = {
  ENERO: 1, FEBRERO: 2, MARZO: 3, ABRIL: 4, MAYO: 5, JUNIO: 6, JULIO: 7,
  AGOSTO: 8, SEPTIEMBRE: 9, SETIEMBRE: 9, OCTUBRE: 10, NOVIEMBRE: 11, DICIEMBRE: 12,
};
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** Vigencia: "DESDE EL 01/04/2026 HASTA EL 30/09/2026", "ENTRE EL 1 DE OCTUBRE Y EL 31 DE DICIEMBRE DE 2026", "LOS LUNES DE DICIEMBRE DEL 2026". */
export function parseValidity(t: string): { from: string | null; to: string | null } {
  const u = t.toUpperCase();
  let m = u.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})[^\d]{1,40}?(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return { from: iso(+m[3], +m[2], +m[1]), to: iso(+m[6], +m[5], +m[4]) };
  const mon = Object.keys(MONTHS).join("|");
  m = u.match(new RegExp(`(\\d{1,2}) DE (${mon})(?: DE(?:L)? (\\d{4}))?[^\\d]{1,20}?(\\d{1,2}) DE (${mon}) DE(?:L)? (\\d{4})`));
  if (m) {
    const y2 = +m[6];
    return { from: iso(m[3] ? +m[3] : y2, MONTHS[m[2]], +m[1]), to: iso(y2, MONTHS[m[5]], +m[4]) };
  }
  m = u.match(new RegExp(`(?:LOS|TODOS LOS) [A-ZÁÉÍÓÚ]+ DE (${mon}) DE(?:L)? (\\d{4})`));
  if (m) {
    const y = +m[2], mo = MONTHS[m[1]];
    return { from: iso(y, mo, 1), to: iso(y, mo, new Date(y, mo, 0).getDate()) };
  }
  return { from: null, to: null };
}

export function parseNetworks(t: string): string[] {
  const u = t.toUpperCase();
  return ["VISA", "MASTERCARD", "AMERICAN EXPRESS", "CABAL", "NARANJA"]
    .filter((n) => u.includes(n))
    .map((n) => (n === "AMERICAN EXPRESS" ? "Amex" : n[0] + n.slice(1).toLowerCase()));
}

export function parseCardTypes(t: string): string[] {
  const u = t.toUpperCase();
  const out: string[] = [];
  if (/CR[ÉE]DITO/.test(u)) out.push("credit");
  if (/D[ÉE]BITO/.test(u)) out.push("debit");
  return out;
}

/** Cuotas sin interés no son un descuento: se guardan aparte para mostrarlas como beneficio. */
export function parseKind(t: string): "discount" | "installments" {
  return parseDiscountPct(t) == null && /CUOTAS?\s+SIN\s+INTER[ÉE]S|PLAN\s+Z|CERO\s+INTER[ÉE]S/i.test(t) ? "installments" : "discount";
}

/** Beneficios para grupos especiales (fuera del MVP por decisión del equipo). */
export function parseAudience(t: string): "general" | "special" {
  return /JUBILAD|ANSES|PENSIONAD|EMPLEADOS?\s+P[ÚU]BLICOS?|CLUB\s+LA\s+NACI[ÓO]N/i.test(t) ? "special" : "general";
}
