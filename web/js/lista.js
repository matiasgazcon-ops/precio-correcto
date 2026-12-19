// "Armá tu lista": el usuario escribe lo que quiere comprar (un producto por renglón) y la app
// le pregunta lo que falta (variedad, tamaño, marca, cantidad) para armar un carrito
// por cada supermercado. Al final compara los carritos con las promos aplicadas.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { html } from "htm/preact";
import { CHAINS } from "./config.js";
import { fetchCandidates } from "./api.js";
import { priceWithStorePromo, bestBankPromo, DAY_NAMES } from "./engine.js";
import { animateIn } from "./motion.js";

const money = (n) => "$" + Math.round(n).toLocaleString("es-AR");
const norm = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/(\d),(\d)/g, "$1.$2").replace(/(\d)\s+(l|lt|ml|cc|g|gr|kg|cm3)\b/g, "$1$2").replace(/-/g, " ").replace(/\s+/g, " ").trim();
const brandOf = (p) => p.attributes?.marca || p.brand || "";

const EXAMPLE = `2 agua sin gas
leche
yerba
coca cola 2.25
fideos

prefiero: La Serenísima, Taragüí
no quiero: Glaciar`;

/* ---------- Lectura de la lista ---------- */

/** Separa los productos de las preferencias ("prefiero: …") y exclusiones ("no quiero: …" / "sin marca: …"). */
export function parseList(text) {
  const items = [], prefer = [], exclude = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    let m;
    if ((m = line.match(/^(prefiero|preferidas?|marcas?\s+preferidas?|\+)\s*:?\s*(.+)$/i))) { prefer.push(...splitBrands(m[2])); continue; }
    if ((m = line.match(/^(no\s+quiero|excluir|evitar|sin\s+marcas?|-)\s*:?\s*(.+)$/i))) { exclude.push(...splitBrands(m[2])); continue; }
    m = line.match(/^(\d{1,2})\s*(?:x\s+|u\s+|unidades?\s+(?:de\s+)?)?(.+)$/i);
    // "2 agua" = 2 unidades; "2.25" o "2,25" al principio no es una cantidad.
    if (m && !/^[.,]\d/.test(m[2])) items.push({ text: m[2].trim(), qty: +m[1] });
    else items.push({ text: line, qty: 1 });
  }
  return { items, prefer, exclude };
}
const splitBrands = (s) => s.split(/[,;]| y /).map((b) => b.trim()).filter(Boolean);

/* ---------- Preguntas ---------- */

// Orden de las preguntas (el de Mat: variedad, tamaño, marca; la cantidad se cambia en la lista).
// No preguntamos por sección ni categoría: cada cadena las nombra distinto y elegir una dejaría afuera a las otras.
// "variantes" es una lista (un producto puede ser "Sin Gas" y "Bajo Sodio").
const QUESTIONS = [
  { key: "variantes", label: "¿Qué variedad?", get: (p) => p.attributes?.variantes ?? [], multi: true },
  { key: "contenido", label: "¿De qué tamaño?", get: (p) => p.attributes?.contenido },
  // "pack" viene como número (6 = pack de 6); sin pack es suelto.
  { key: "pack", label: "¿Suelto o en pack?", get: (p) => (p.attributes?.pack ? `Pack x${p.attributes.pack}` : "Suelto") },
  { key: "marca", label: "¿Qué marca?", get: brandOf },
];

// Comparamos sin tildes ni mayúsculas: "Cbsé" y "CBSE" son la misma marca.
const has = (p, q, v) => { const k = norm(v); return q.multi ? q.get(p).some((x) => norm(x) === k) : norm(q.get(p)) === k; };

/** Valores posibles de una pregunta entre los candidatos (agrupando los que sólo difieren en tildes), con cuántos productos tiene cada uno. */
function valuesFor(cands, q) {
  const m = new Map();
  for (const p of cands) {
    const seen = new Set();
    for (const v of q.multi ? q.get(p) : [q.get(p)]) {
      const k = norm(v);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      const e = m.get(k) ?? { value: v, count: 0, names: new Map() };
      e.count++;
      e.names.set(v, (e.names.get(v) ?? 0) + 1);
      m.set(k, e);
    }
  }
  // Mostramos la forma más común de escribirlo.
  return [...m.values()].map((e) => ({ value: [...e.names].sort((a, b) => b[1] - a[1])[0][0], count: e.count }))
    .sort((a, b) => b.count - a.count);
}

/** ¿El renglón ya dice este valor? (ej. "agua sin gas" ya dice la variedad "Sin Gas"; "coca 2.25" ya dice el tamaño "2,25 L"). */
function mentioned(text, value, q) {
  const t = ` ${norm(text)} `, v = norm(value);
  if (t.includes(` ${v} `)) return true;
  const num = q?.key === "contenido" && v.match(/^\d+(\.\d+)?/);
  return !!num && t.includes(` ${num[0]} `);
}

/**
 * Se queda con los productos que son lo que pediste y no sólo lo mencionan:
 * "leche" -> "Leche Entera La Serenísima" sí, "Chocolate Milka con leche" no.
 * Si nada pasa el filtro (ej. escribiste sólo la marca), deja todo.
 */
function relevant(item, cands) {
  const words = norm(item.text).split(" ").filter((w) => w && !/^\d/.test(w));
  if (!words.length) return cands;
  const first = words[0];
  const ok = cands.filter((p) => {
    // Sólo el nombre: el "tipo" calculado a veces sale mal (en "Chocolate Milka con leche" queda "Leche").
    const name = norm(p.name), brand = norm(brandOf(p));
    return name.startsWith(first) || (brand && (brand.startsWith(first) || ` ${norm(item.text)} `.includes(` ${brand} `)));
  });
  return ok.length ? ok : cands;
}

/**
 * Aplica las respuestas a los candidatos y devuelve la próxima pregunta (o null si ya está todo).
 * answers: { [key]: valor | "*" (cualquiera) | "$cheapest" | "$prefer" }
 */
function step(item, cands, answers, prefs) {
  let rest = cands;
  for (const q of QUESTIONS) {
    const vals = valuesFor(rest, q);
    const a = answers[q.key];
    if (q.key === "marca") {
      if (a === "$cheapest" || a === "*") continue;
      if (a === "$prefer") { rest = rest.filter((p) => prefs.prefer.some((b) => sameBrand(brandOf(p), b))); continue; }
    }
    if (a && a !== "*") { rest = rest.filter((p) => has(p, q, a)); continue; }
    if (a === "*") continue;
    // Sin respuesta todavía: si el renglón ya menciona un valor, filtramos solos.
    const said = vals.filter((v) => mentioned(item.text, v.value, q));
    if (said.length) { rest = rest.filter((p) => said.some((v) => has(p, q, v.value))); continue; }
    // Si casi todos tienen el mismo valor (o ninguno lo tiene), no vale la pena preguntar.
    const withValue = vals.reduce((n, v) => n + v.count, 0);
    if (vals.length < 2 || (q.key !== "marca" && withValue < rest.length * 0.3)) continue;
    return { rest, question: q, values: vals };
  }
  return { rest, question: null };
}

const sameBrand = (a, b) => norm(a) === norm(b) || norm(a).startsWith(norm(b) + " ");

/* ---------- Carrito por supermercado ---------- */

/** Para cada cadena, el producto más conveniente de cada renglón (con la promo de la tienda aplicada). */
export function buildCarts(resolved, bankPromos, methods, weekday) {
  const carts = CHAINS.map((chain) => {
    const lines = [], missing = [];
    let subtotal = 0, list = 0;
    for (const r of resolved) {
      let best = null;
      for (const p of r.matches) {
        const offer = p.offers?.[chain.id];
        if (!offer) continue;
        const { total, applied } = priceWithStorePromo(offer.price, r.item.qty, offer.promo);
        if (!best || total < best.total) best = { product: p, total, applied, list: offer.price * r.item.qty };
      }
      if (!best) { missing.push(r); continue; }
      lines.push({ r, ...best });
      subtotal += best.total;
      list += best.list;
    }
    const bank = bestBankPromo(bankPromos, chain.id, subtotal, methods, weekday);
    const total = subtotal - (bank?.saving ?? 0);
    return { chain, lines, missing, subtotal, storeSavings: list - subtotal, bank, total };
  });
  // Primero los que tienen todo; entre esos, el más barato.
  carts.sort((a, b) => a.missing.length - b.missing.length || a.total - b.total);
  return carts;
}

/** Referencia: comprando cada cosa donde sale más barata (en varios súper). */
function mixedCart(carts, resolved) {
  let total = 0;
  const where = new Set();
  for (const r of resolved) {
    let best = null;
    for (const c of carts) {
      const l = c.lines.find((x) => x.r === r);
      if (l && (!best || l.total < best.total)) best = { total: l.total, chain: c.chain };
    }
    if (best) { total += best.total; where.add(best.chain.name); }
  }
  return { total, where: [...where] };
}

/* ---------- Pantalla ---------- */

export function ListBuilder({ ChainLogo, bankPromos, methods, addToCart }) {
  const [text, setText] = useState(() => localStorage.getItem("pc_list") ?? "");
  const [phase, setPhase] = useState("edit"); // edit | ask | result
  const [parsed, setParsed] = useState(null);
  const [cands, setCands] = useState({}); // texto del renglón -> productos
  const [answers, setAnswers] = useState(() => { try { return JSON.parse(localStorage.getItem("pc_list_answers")) ?? {}; } catch { return {}; } });
  const [qty, setQty] = useState({});
  const [error, setError] = useState(null);
  const [day, setDay] = useState(new Date().getDay());

  useEffect(() => { localStorage.setItem("pc_list", text); }, [text]);
  useEffect(() => { localStorage.setItem("pc_list_answers", JSON.stringify(answers)); }, [answers]);

  const start = async () => {
    const p = parseList(text);
    if (!p.items.length) { setError("Escribí al menos un producto."); return; }
    setError(null);
    setParsed(p);
    setPhase("ask");
    // Buscamos los candidatos de todos los renglones en paralelo.
    const missing = p.items.filter((i) => !cands[i.text]);
    const found = await Promise.all(missing.map((i) => fetchCandidates(i.text).catch(() => [])));
    setCands((c) => { const n = { ...c }; missing.forEach((i, k) => { n[i.text] = found[k]; }); return n; });
  };

  // Estado de cada renglón: sus candidatos (sin las marcas excluidas) y la próxima pregunta.
  const rows = useMemo(() => {
    if (!parsed) return [];
    return parsed.items.map((item) => {
      const all = cands[item.text];
      if (!all) return { item, loading: true };
      const rel = relevant(item, all);
      const allowed = rel.filter((p) => !parsed.exclude.some((b) => sameBrand(brandOf(p), b)));
      const a = answers[item.text] ?? {};
      const s = step(item, allowed, a, parsed);
      const q = qty[item.text] ?? item.qty;
      return { item: { ...item, qty: q }, answers: a, found: all.length, excluded: rel.length - allowed.length, ...s, matches: s.rest };
    });
  }, [parsed, cands, answers, qty]);

  const current = rows.find((r) => !r.loading && r.question && r.matches.length);
  const loading = rows.some((r) => r.loading);
  const answer = (row, key, value) => setAnswers((all) => ({ ...all, [row.item.text]: { ...(all[row.item.text] ?? {}), [key]: value } }));
  const reset = (row) => setAnswers((all) => { const n = { ...all }; delete n[row.item.text]; return n; });

  if (phase === "edit") return html`<section class="panel lista">
    <h1>Armá tu carrito desde una lista</h1>
    <p class="lead">Escribí lo que querés comprar, un producto por renglón. Te vamos a preguntar lo que falte (variedad, tamaño, marca) y armamos el carrito de cada supermercado para compararlos.</p>
    <div class="lista-grid">
      <textarea class="list-input" rows="12" placeholder=${EXAMPLE} value=${text} onInput=${(e) => setText(e.target.value)} aria-label="Tu lista de compras"></textarea>
      <aside class="list-help">
        <h3>Cómo escribirla</h3>
        <ul>
          <li><b>2 agua</b>: un número adelante es la cantidad.</li>
          <li><b>agua sin gas 2.25</b>: si ya decís la variedad o el tamaño, no te lo preguntamos.</li>
          <li><b>prefiero: Villavicencio, Ser</b>: tus marcas preferidas.</li>
          <li><b>no quiero: Glaciar</b>: marcas que nunca querés.</li>
        </ul>
        ${!text ? html`<button class="ghost" onClick=${() => setText(EXAMPLE)}>Usar un ejemplo</button>` : null}
      </aside>
    </div>
    ${error ? html`<p class="empty">${error}</p>` : null}
    <button class="cta" onClick=${start}>Armar carritos →</button>
  </section>`;

  const done = rows.length && !loading && !current;
  return html`<section class="lista-flow">
    <div class="panel list-items">
      <div class="list-head"><h1>Tu lista</h1><button class="ghost" onClick=${() => setPhase("edit")}>Editar lista</button></div>
      ${parsed.prefer.length || parsed.exclude.length ? html`<p class="prefs">
        ${parsed.prefer.map((b) => html`<span class="pref">★ ${b}</span>`)}
        ${parsed.exclude.map((b) => html`<span class="pref no">✕ ${b}</span>`)}</p>` : null}
      <ol class="rows">${rows.map((r) => html`<${RowSummary} key=${r.item.text} row=${r} active=${r === current} onReset=${() => reset(r)}
        onQty=${(n) => setQty((x) => ({ ...x, [r.item.text]: Math.max(1, n) }))} />`)}</ol>
    </div>
    <div class="list-main">
      ${loading ? html`<div class="panel"><p class="lead">Buscando productos…</p></div>` : null}
      ${current ? html`<${Question} key=${current.item.text + current.question.key} row=${current} prefs=${parsed} onAnswer=${(v) => answer(current, current.question.key, v)} />` : null}
      ${done ? html`<${Comparison} rows=${rows.filter((r) => r.matches?.length)} empty=${rows.filter((r) => !r.loading && !r.matches?.length)}
        bankPromos=${bankPromos} methods=${methods} day=${day} setDay=${setDay} ChainLogo=${ChainLogo} addToCart=${addToCart} />` : null}
    </div>
  </section>`;
}

function RowSummary({ row, active, onReset, onQty }) {
  const picked = Object.entries(row.answers ?? {}).map(([k, v]) => v === "*" ? null : v === "$cheapest" ? "la más barata" : v === "$prefer" ? "marca preferida" : v).filter(Boolean);
  const status = row.loading ? "buscando…" : !row.matches?.length ? "no lo encontramos" : row.question ? (active ? "eligiendo…" : "falta elegir") : `${row.matches.length} ${row.matches.length === 1 ? "opción" : "opciones"}`;
  return html`<li class=${"row" + (active ? " on" : "") + (!row.loading && !row.matches?.length ? " bad" : "")}>
    <div class="row-top">
      <div class="stepper small"><button onClick=${() => onQty(row.item.qty - 1)} aria-label="Menos">−</button><span>${row.item.qty}</span><button onClick=${() => onQty(row.item.qty + 1)} aria-label="Más">+</button></div>
      <b>${row.item.text}</b>
      ${picked.length ? html`<button class="link" onClick=${onReset} title="Volver a elegir">cambiar</button>` : null}
    </div>
    <small>${picked.length ? picked.join(" · ") + " — " : ""}${status}</small>
  </li>`;
}

function Question({ row, prefs, onAnswer }) {
  const ref = useRef();
  useEffect(() => { if (ref.current) animateIn(ref.current.querySelectorAll(".opt"), { y: 10, step: 25 }); }, []);
  const q = row.question;
  const isBrand = q.key === "marca";
  const prefVals = isBrand ? row.values.filter((v) => prefs.prefer.some((b) => sameBrand(v.value, b))) : [];
  const others = row.values.filter((v) => !prefVals.includes(v));
  const cheapest = (vals) => {
    // Precio más bajo en cualquier cadena entre los productos de cada opción (para mostrar "desde $…").
    const out = {};
    for (const v of vals) {
      const ps = row.matches.filter((p) => has(p, q, v.value));
      out[v.value] = Math.min(...ps.flatMap((p) => Object.values(p.offers ?? {}).map((o) => o.price)));
    }
    return out;
  };
  const from = isBrand ? cheapest(row.values) : {};
  const [showAll, setShowAll] = useState(false);
  const list = showAll ? others : others.slice(0, 12);
  return html`<div class="panel question" ref=${ref}>
    <p class="kicker">${row.item.qty} × ${row.item.text} · ${row.matches.length} productos</p>
    <h2>${q.label}</h2>
    <div class="opts">
      ${isBrand ? html`<button class="opt special" onClick=${() => onAnswer("$cheapest")}><b>La más barata</b><small>en cada supermercado</small></button>` : null}
      ${isBrand && prefVals.length ? html`<button class="opt special pref" onClick=${() => onAnswer("$prefer")}><b>★ Mis preferidas</b><small>la más barata entre ${prefVals.map((v) => v.value).join(", ")}</small></button>` : null}
      ${[...prefVals, ...list].map((v) => html`<button class=${"opt" + (prefVals.includes(v) ? " pref" : "")} key=${v.value} onClick=${() => onAnswer(v.value)}>
        <b>${prefVals.includes(v) ? "★ " : ""}${v.value}</b><small>${v.count} producto${v.count === 1 ? "" : "s"}${from[v.value] && isFinite(from[v.value]) ? ` · desde ${money(from[v.value])}` : ""}</small></button>`)}
      <button class="opt any" onClick=${() => onAnswer("*")}><b>Me da igual</b><small>cualquiera</small></button>
    </div>
    ${others.length > 12 && !showAll ? html`<button class="link" onClick=${() => setShowAll(true)}>Ver las ${others.length} opciones</button>` : null}
    ${row.excluded ? html`<p class="fine">Sacamos ${row.excluded} producto${row.excluded === 1 ? "" : "s"} de marcas que no querés.</p>` : null}
  </div>`;
}

function Comparison({ rows, empty, bankPromos, methods, day, setDay, ChainLogo, addToCart }) {
  const carts = useMemo(() => buildCarts(rows, bankPromos, methods, day), [rows, bankPromos, methods, day]);
  const mixed = useMemo(() => mixedCart(carts, rows), [carts, rows]);
  const [open, setOpen] = useState(null);
  const bars = useRef();
  useEffect(() => { if (bars.current) animateIn(bars.current.children, { x: -20, step: 70 }); }, [carts]);
  const best = carts[0];
  const max = Math.max(...carts.map((c) => c.total), 1);
  const complete = carts.filter((c) => !c.missing.length);
  const worst = complete.length ? complete[complete.length - 1] : null;

  return html`<div class="comparison">
    <div class="panel">
      <div class="list-head"><h2>Tu carrito en cada supermercado</h2>
        <div class="daypick">Comprando el <select value=${day} onChange=${(e) => setDay(+e.target.value)}>${DAY_NAMES.map((d, i) => html`<option value=${i}>${d}${i === new Date().getDay() ? " (hoy)" : ""}</option>`)}</select></div>
      </div>
      <ol class="bars" ref=${bars}>${carts.map((c, i) => html`<li key=${c.chain.id} class=${"bar-row" + (i === 0 ? " win" : "") + (c.missing.length ? " partial" : "")}
          onClick=${() => setOpen(open === c.chain.id ? null : c.chain.id)}>
        <span class="bar-name"><${ChainLogo} chain=${c.chain} size=${24} />${c.chain.name}</span>
        <span class="bar-track"><span class="bar" style=${{ width: `${Math.max(6, (c.total / max) * 100)}%`, "--c": c.chain.color }}>
          ${c.storeSavings + (c.bank?.saving ?? 0) > 0 ? html`<span class="bar-save" style=${{ width: `${((c.storeSavings + (c.bank?.saving ?? 0)) / (c.total + c.storeSavings + (c.bank?.saving ?? 0))) * 100}%` }}></span>` : null}
        </span></span>
        <span class="bar-total">${money(c.total)}${i === 0 ? html`<small class="crown">carrito óptimo${c.missing.length ? ` · faltan ${c.missing.length}` : ""}</small>` : c.missing.length ? html`<small>faltan ${c.missing.length}</small>` : html`<small>+${money(c.total - best.total)}</small>`}</span>
      </li>`)}</ol>
      <p class="legend"><span class="sw"></span> Ahorro con promos de la tienda y de tu banco · tocá un supermercado para ver su carrito</p>
      ${worst && worst !== best ? html`<p class="save-line">Comprando en <b>${best.chain.name}</b> ahorrás <b>${money(worst.total - best.total)}</b> frente a ${worst.chain.name}.</p>` : null}
      ${mixed.where.length > 1 && mixed.total < best.total - 1 ? html`<p class="fine">Si comprás cada cosa donde está más barata (${mixed.where.join(", ")}) gastarías ${money(mixed.total)} antes de descuentos bancarios.</p>` : null}
      ${!methods.length ? html`<p class="fine"><a href="#/perfil">Cargá tus bancos y billeteras</a> para sumar sus descuentos.</p>` : null}
      ${empty.length ? html`<p class="fine">No encontramos: ${empty.map((r) => r.item.text).join(", ")}.</p>` : null}
    </div>
    ${carts.filter((c) => c.chain.id === (open ?? best.chain.id)).map((c) => html`<div class="panel cart-detail" key=${c.chain.id} style=${{ "--c": c.chain.color }}>
      <div class="list-head"><h2><${ChainLogo} chain=${c.chain} size=${28} /> Carrito en ${c.chain.name}</h2>
        <button class="cta small" onClick=${() => addToCart(c.lines.map((l) => ({ product: l.product, qty: l.r.item.qty })))}>Pasar a mi carrito</button></div>
      <ul class="lines">${c.lines.map((l) => html`<li key=${l.r.item.text}>
        <span class="name"><small>${l.r.item.qty} ×</small> ${l.product.name}${l.applied ? html` <span class="promo-chip">${l.applied}</span>` : null}</span>
        <span class="ct">${l.total < l.list ? html`<s>${money(l.list)}</s> ` : null}${money(l.total)}</span></li>`)}
        ${c.missing.map((r) => html`<li class="miss" key=${r.item.text}><span class="name">${r.item.text}</span><span class="ct">no lo tiene</span></li>`)}</ul>
      <div class="sum">
        <p><span>Subtotal con promos de la tienda</span><b>${money(c.subtotal)}</b></p>
        ${c.storeSavings > 0 ? html`<p class="g"><span>Ahorro en promos de la tienda</span><b>−${money(c.storeSavings)}</b></p>` : null}
        ${c.bank ? html`<p class="g"><span>${c.bank.promo.issuers.join(" / ") || c.bank.promo.networks.join(" / ") || "Tu medio de pago"} (${c.bank.promo.discount_pct}%${c.bank.promo.cap_amount ? `, tope ${money(c.bank.promo.cap_amount)}` : ""})</span><b>−${money(c.bank.saving)}</b></p>` : null}
        <p class="tot"><span>Total</span><b>${money(c.total)}</b></p>
      </div>
    </div>`)}
  </div>`;
}
