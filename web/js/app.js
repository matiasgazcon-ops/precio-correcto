import { render } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { html } from "htm/preact";
import { animateIn, bump } from "./motion.js";
import { CHAINS, PAYMENT_GROUPS, paymentLogo } from "./config.js";
import { fetchCategories, fetchProducts, fetchBankPromos, fetchDealCandidates, fetchFacets, fetchByIds } from "./api.js";
import { ListBuilder } from "./lista.js";
import { recommend, DAY_NAMES, unitPrice, promoLabels, bestStoreDeal, lowPriceDeal } from "./engine.js";

const money = (n) => "$" + Math.round(n).toLocaleString("es-AR");
const store = {
  load: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  save: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
};

function useHashRoute() {
  const [route, setRoute] = useState(location.hash.slice(1) || "/");
  useEffect(() => {
    const on = () => { setRoute(location.hash.slice(1) || "/"); window.scrollTo({ top: 0, behavior: "smooth" }); };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return route;
}

/* ---------- Logos y fotos ---------- */
const chainById = Object.fromEntries(CHAINS.map((c) => [c.id, c]));
const initials = (t) => t.replace(/^banco\s+/i, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

/** Logo con respaldo: si la imagen no carga, muestra las iniciales. */
function Logo({ src, name, size = 22, color }) {
  const [bad, setBad] = useState(!src);
  if (bad) return html`<span class="logo-fb" title=${name} style=${{ width: size, height: size, fontSize: size * 0.42, background: color ?? "#334" }}>${initials(name)}</span>`;
  return html`<img class="logo-img" src=${src} alt=${name} title=${name} width=${size} height=${size} loading="lazy" onError=${() => setBad(true)} />`;
}
const ChainLogo = ({ chain, size }) => html`<${Logo} src=${chain.logo} name=${chain.name} size=${size} color=${chain.color} />`;
const PayLogo = ({ name, size }) => html`<${Logo} src=${paymentLogo(name)} name=${name} size=${size} />`;

/** Foto chica: las fotos de VTEX aceptan un tamaño en la URL (ids/123-300-300/). */
const thumb = (url) => url?.replace(/(\/arquivos\/ids\/\d+)\//, "$1-300-300/");

function Photo({ product }) {
  const [bad, setBad] = useState(!product.image_url);
  if (bad) {
    const hue = [...(product.brand || product.name)].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
    return html`<div class="photo mono" style=${{ "--h": hue }}><span>${initials(product.brand || product.name)}</span></div>`;
  }
  return html`<div class="photo"><img src=${thumb(product.image_url)} alt=${product.name} loading="lazy" referrerpolicy="no-referrer" onError=${() => setBad(true)} /></div>`;
}

/* ---------- Tarjeta de producto ---------- */
function PriceRow({ chain, offer, avg }) {
  if (!offer) return html`<li class="price-row missing"><${ChainLogo} chain=${chain} size=${18} />${chain.name}<span class="val">—</span></li>`;
  const eff = unitPrice(offer);
  const diff = eff - avg;
  const cls = Math.abs(diff) < 0.5 ? "even" : diff < 0 ? "below" : "above";
  const chip = promoLabels(offer.promo)[0];
  return html`<li class=${"price-row " + cls} title=${offer.promo ?? ""}>
    <${ChainLogo} chain=${chain} size=${18} />${chain.name}
    ${chip ? html`<span class="promo-chip">${chip}</span>` : null}
    <span class="val">${eff < offer.price ? html`<s>${money(offer.price)}</s> ` : null}${money(eff)}</span>
  </li>`;
}

function AddButton({ qty, onAdd, onRemove }) {
  return qty
    ? html`<div class="stepper"><button onClick=${onRemove} aria-label="Quitar">−</button><span>${qty}</span><button onClick=${onAdd} aria-label="Agregar">+</button></div>`
    : html`<button class="add" onClick=${onAdd}>Agregar</button>`;
}

/** Atributos del producto como chips: tocarlos filtra el catálogo por ese valor. */
function AttrChips({ attrs, onPick, active = {} }) {
  if (!attrs) return null;
  const list = [["tipo", attrs.tipo], ["contenido", attrs.contenido], ["envase", attrs.envase],
    ...(attrs.variantes ?? []).map((v) => ["variantes", v]), ["talle", attrs.talle], ["color", attrs.color]].filter(([, v]) => v);
  if (!list.length) return null;
  return html`<div class="attrs">${list.map(([k, v]) => html`<button key=${k + v} class=${"attr" + (active[k] === v ? " on" : "")}
    title="Filtrar por este atributo" onClick=${() => onPick?.(k, v)}>${v}</button>`)}</div>`;
}

function ProductCard({ product, qty, onAdd, onRemove, onPick, active }) {
  const prices = Object.values(product.offers ?? {}).map(unitPrice);
  const cheapest = prices.length ? Math.min(...prices) : null;
  const exclusive = product.chain_count === 1 ? CHAINS.find((c) => product.offers[c.id]) : null;
  return html`<article class="card">
    <${Photo} product=${product} />
    <div class="title">
      <p class="brand">${product.brand ?? ""}${exclusive ? html` <span class="excl">Solo en ${exclusive.name}</span>` : null}</p>
      <h3>${product.name}</h3>
      <${AttrChips} attrs=${product.attributes} onPick=${onPick} active=${active} />
    </div>
    <ul class="prices">${CHAINS.map((c) => html`<${PriceRow} key=${c.id} chain=${c} offer=${product.offers[c.id]} avg=${product.avg_price} />`)}</ul>
    <footer>
      <div class="avg"><small>Promedio</small><strong>${money(product.avg_price)}</strong>${cheapest != null ? html`<small class="from">desde ${money(cheapest)}</small>` : null}</div>
      <${AddButton} qty=${qty} onAdd=${onAdd} onRemove=${onRemove} />
    </footer>
  </article>`;
}

/* ---------- Mejores ofertas ---------- */
const DEAL_KINDS = {
  bank: { label: "Descuento bancario", cls: "k-bank" },
  store: { label: "Promo de tienda", cls: "k-store" },
  low: { label: "Precio muy bajo", cls: "k-low" },
};

function DealCard({ product, deal, kind, qty, onAdd, onRemove }) {
  const chain = chainById[deal.chainId];
  const k = DEAL_KINDS[kind];
  return html`<article class=${"deal " + k.cls}>
    <span class="kind">${k.label}</span>
    <span class="pct">-${Math.round(deal.pct)}%</span>
    <${Photo} product=${product} />
    <h3>${product.name}</h3>
    <p class="where"><${ChainLogo} chain=${chain} size=${20} /> en <b>${chain.name}</b></p>
    ${kind === "store"
      ? html`<p class="how"><span class="promo-chip">${deal.label}</span> ${money(deal.unit)} c/u <s>${money(deal.price)}</s></p>`
      : html`<p class="how"><b>${money(deal.price)}</b> vs. ${money(deal.othersAvg)} en las demás</p>`}
    <${AddButton} qty=${qty} onAdd=${onAdd} onRemove=${onRemove} />
  </article>`;
}

function BankTodayCard({ promo, mine }) {
  const chain = chainById[promo.chain_id];
  const names = [...promo.issuers, ...promo.networks.filter((n) => !promo.issuers.length || n === "Cabal")];
  return html`<article class=${"bankcard" + (mine ? " mine" : "")} style=${{ "--c": chain?.color }}>
    <span class="kind">Descuento bancario</span>
    ${mine ? html`<span class="mine-tag">Lo tenés</span>` : null}
    <div class="bank-top">${chain ? html`<${ChainLogo} chain=${chain} size=${34} />` : null}<span class="big">${Math.round(promo.discount_pct)}%</span></div>
    <div class="paylogos">${(names.length ? names : ["Todos los medios"]).slice(0, 4).map((n) => html`<span class="pay"><${PayLogo} name=${n} size=${22} />${n}</span>`)}</div>
    <p class="cond">${chain?.name ?? ""} · ${promo.channel === "online" ? "online" : promo.channel === "store" ? "en tienda" : "online y en tienda"}${promo.cap_amount ? ` · tope ${money(promo.cap_amount)}` : ""}${promo.min_purchase ? ` · mín. ${money(promo.min_purchase)}` : ""}</p>
  </article>`;
}

function Rail({ title, kicker, tone, children, more }) {
  const ref = useRef();
  useEffect(() => { if (ref.current) animateIn(ref.current.children, { x: 24, step: 50 }); }, [children?.length]);
  return html`<section class=${"band " + tone}>
    <div class="band-head"><p class="kicker">${kicker}</p><h2>${title}</h2>${more}</div>
    <div class="rail" ref=${ref}>${children}</div>
  </section>`;
}

function Deals({ cart, setQty, bankPromos, methods }) {
  const [cands, setCands] = useState(null);
  useEffect(() => { fetchDealCandidates().then(setCands).catch(() => setCands({ low: [], promo: [] })); }, []);
  const today = new Date().getDay();
  const bankToday = useMemo(() => bankPromos
    .filter((p) => p.discount_pct && (!p.weekdays.length || p.weekdays.includes(today)))
    .map((p) => ({ p, mine: methods.some((m) => [...p.issuers, ...p.networks].some((n) => n.toLowerCase().includes(m.toLowerCase()) || m.toLowerCase().includes(n.toLowerCase()))) }))
    .sort((a, b) => (b.mine - a.mine) || b.p.discount_pct - a.p.discount_pct), [bankPromos, methods]);
  const { store, low } = useMemo(() => {
    if (!cands) return { store: [], low: [] };
    const store = cands.promo.map((product) => ({ product, deal: bestStoreDeal(product) }))
      .filter((d) => d.deal && d.deal.pct >= 20).sort((a, b) => b.deal.pct - a.deal.pct).slice(0, 12);
    const seen = new Set(store.map((d) => d.product.id));
    const low = cands.low.filter((p) => !seen.has(p.id)).map((product) => ({ product, deal: lowPriceDeal(product) }))
      .filter((d) => d.deal && d.deal.pct >= 12).sort((a, b) => b.deal.pct - a.deal.pct).slice(0, 12);
    return { store, low };
  }, [cands]);
  const card = (kind) => ({ product, deal }) => html`<${DealCard} key=${product.id} product=${product} deal=${deal} kind=${kind}
    qty=${cart[product.id]?.qty ?? 0} onAdd=${() => setQty(product, (cart[product.id]?.qty ?? 0) + 1)} onRemove=${() => setQty(product, (cart[product.id]?.qty ?? 0) - 1)} />`;

  return html`
    ${bankToday.length ? html`<${Rail} tone="t-bank" kicker=${"Hoy " + DAY_NAMES[today]} title="Descuentos bancarios de hoy"
      more=${!methods.length ? html`<a class="band-link" href="#/perfil">Cargá tus bancos y te marcamos los tuyos →</a>` : null}>
      ${bankToday.map(({ p, mine }) => html`<${BankTodayCard} key=${p.id} promo=${p} mine=${mine} />`)}</${Rail}>` : null}
    ${store.length ? html`<${Rail} tone="t-store" kicker="Promos de las cadenas" title="2x1, segundas unidades y descuentos">${store.map(card("store"))}</${Rail}>` : null}
    ${low.length ? html`<${Rail} tone="t-low" kicker="Diferencias grandes" title="Precios muy por debajo del resto">${low.map(card("low"))}</${Rail}>` : null}
    ${!cands ? html`<div class="band t-store"><p class="loading-deals">Buscando las mejores ofertas…</p></div>` : null}`;
}

/* ---------- Portada ---------- */
function Hero() {
  const logos = [...CHAINS.map((c) => ({ name: c.name, src: c.logo, color: c.color })), ...PAYMENT_GROUPS.flatMap((g) => g.items).map((n) => ({ name: n, src: paymentLogo(n) }))];
  return html`<div class="hero">
    <div class="hero-in">
      <p class="kicker">Coto · Disco · Jumbo · Carrefour · Dia</p>
      <h1>¿Dónde te conviene <em>hacer la compra</em> hoy?</h1>
      <p class="sub">Comparamos precios, promos de cada cadena y descuentos de tu banco o billetera. En <b class="g">verde</b> lo que está debajo del promedio, en <b class="r">rojo</b> lo que está arriba.</p>
    </div>
    <div class="marquee" aria-hidden="true"><div class="track">${[...logos, ...logos].map((l, i) => html`<span class="mq" key=${i}><${Logo} src=${l.src} name=${l.name} size=${28} color=${l.color} />${l.name}</span>`)}</div></div>
  </div>`;
}

/* ---------- Catálogo ---------- */
function Catalog({ categories, cart, setQty, bankPromos, methods, search }) {
  const [cat, setCat] = useState(null);
  const [sub, setSub] = useState(null);
  const [q, setQ] = useState(search.trim());
  const [attrs, setAttrs] = useState({});
  const [facets, setFacets] = useState([]);
  const [data, setData] = useState({ rows: [], total: 0, loading: true });
  const grid = useRef();
  const head = useRef();

  useEffect(() => { const t = setTimeout(() => setQ(search.trim()), 300); return () => clearTimeout(t); }, [search]);
  const attrKey = JSON.stringify(attrs);
  // La página vuelve a 0 sola cuando cambia cualquier filtro (sin un pedido extra con la página vieja).
  const filterKey = JSON.stringify([cat, sub, q, attrs]);
  const [pager, setPager] = useState({ key: filterKey, n: 0 });
  const page = pager.key === filterKey ? pager.n : 0;
  const setPage = (n) => setPager({ key: filterKey, n });
  // Al buscar, llevamos la vista a los resultados (si quedaron fuera de pantalla).
  useEffect(() => {
    if (!q || !head.current) return;
    const top = head.current.getBoundingClientRect().top;
    const bar = document.querySelector(".top")?.offsetHeight ?? 0;
    if (top < bar || top > innerHeight * 0.6) scrollTo({ top: scrollY + top - bar - 12, behavior: "smooth" });
  }, [q]);
  useEffect(() => {
    setFacets([]);
    if (cat) fetchFacets({ category: cat, subcategory: sub }).then(setFacets).catch(() => {});
  }, [cat, sub]);
  const pick = (k, v) => setAttrs((a) => { const n = { ...a }; if (n[k] === v) delete n[k]; else n[k] = v; return n; });
  const chooseCat = (c, s = null) => { setCat(c); setSub(s); setAttrs({}); };
  useEffect(() => {
    let alive = true;
    setData((d) => ({ ...d, loading: true }));
    fetchProducts({ category: cat, subcategory: sub, search: q, attrs, page }).then((r) => {
      if (!alive) return;
      setData((d) => ({ rows: page ? [...d.rows, ...r.rows] : r.rows, total: r.total, loading: false }));
    }).catch(() => alive && setData({ rows: [], total: 0, loading: false, error: true }));
    return () => { alive = false; };
  }, [filterKey, page]);

  useEffect(() => {
    if (!grid.current || page) return;
    const cards = grid.current.querySelectorAll(".card");
    animateIn(cards, { y: 16, step: 30 });
  }, [data.rows, page]);

  const current = categories.find((c) => c.name === cat);
  return html`<section class="home">
    ${!q ? html`<${Hero} />` : null}
    ${!q ? html`<${Deals} cart=${cart} setQty=${setQty} bankPromos=${bankPromos} methods=${methods} />` : null}
    <div class="catalog-head" ref=${head}><p class="kicker">Catálogo</p><h2>${q ? `Resultados para "${q}"` : "Todos los productos"}</h2></div>
    <nav class="chips">
      <button class=${!cat ? "on" : ""} onClick=${() => chooseCat(null)}>Todo</button>
      ${categories.map((c) => html`<button key=${c.name} class=${cat === c.name ? "on" : ""} onClick=${() => chooseCat(c.name)}>${c.name}<small>${c.count}</small></button>`)}
    </nav>
    ${current?.subs.length ? html`<nav class="chips sub">
      ${current.subs.map((s) => html`<button key=${s.name} class=${sub === s.name ? "on" : ""} onClick=${() => { setSub(sub === s.name ? null : s.name); setAttrs({}); }}>${s.name}</button>`)}
    </nav>` : null}
    ${Object.keys(attrs).length ? html`<div class="picked">Filtrando por ${Object.entries(attrs).map(([k, v]) => html`<button class="attr on" onClick=${() => pick(k, v)}>${v} ✕</button>`)}
      <button class="clear" onClick=${() => setAttrs({})}>Quitar filtros</button></div>` : null}
    ${facets.length ? html`<details class="facets" open=${Object.keys(attrs).length > 0}>
      <summary>Filtrar por atributos</summary>
      ${facets.map((g) => html`<div class="facet" key=${g.key}><span class="fk">${g.label}</span>
        <div class="fv">${g.values.slice(0, 14).map((v) => html`<button key=${v.value} class=${"attr" + (attrs[g.key] === v.value ? " on" : "")} onClick=${() => pick(g.key, v.value)}>${v.value}<small>${v.count}</small></button>`)}</div></div>`)}
    </details>` : null}
    <p class="count">${data.loading && !data.rows.length ? "Buscando…" : `${data.total.toLocaleString("es-AR")} productos`}</p>
    ${!data.loading && !data.error && !data.total ? html`<p class="empty">No encontramos productos${q ? html` para "${q}"` : ""}. Probá con menos palabras o sin filtros.</p>` : null}
    ${data.error ? html`<p class="empty">No pudimos cargar los precios. Probá de nuevo en un rato.</p>` : null}
    <div class="grid" ref=${grid}>
      ${data.rows.map((p) => html`<${ProductCard} key=${p.id} product=${p} qty=${cart[p.id]?.qty ?? 0} onPick=${pick} active=${attrs}
        onAdd=${() => setQty(p, (cart[p.id]?.qty ?? 0) + 1)} onRemove=${() => setQty(p, (cart[p.id]?.qty ?? 0) - 1)} />`)}
    </div>
    ${data.rows.length < data.total ? html`<button class="more" disabled=${data.loading} onClick=${() => setPage(page + 1)}>${data.loading ? "Cargando…" : "Ver más productos"}</button>` : null}
  </section>`;
}

/* ---------- Perfil: medios de pago ---------- */
function Profile({ methods, setMethods }) {
  const toggle = (m) => setMethods(methods.includes(m) ? methods.filter((x) => x !== m) : [...methods, m]);
  return html`<section class="panel">
    <h1>Tus bancos, tarjetas y billeteras</h1>
    <p class="lead">Marcá los que tenés. Los usamos para calcular los descuentos y reintegros que te corresponden. Se guardan solo en este dispositivo.</p>
    ${PAYMENT_GROUPS.map((g) => html`<div class="group" key=${g.title}>
      <h2>${g.title}</h2>
      <div class="toggles">${g.items.map((m) => html`<button key=${m} class=${"toggle" + (methods.includes(m) ? " on" : "")} onClick=${() => toggle(m)}>
        <${PayLogo} name=${m} size=${24} />${m}<span class="check">${methods.includes(m) ? "✓" : ""}</span></button>`)}</div>
    </div>`)}
    <a class="cta" href="#/carrito">Ver mi carrito →</a>
  </section>`;
}

/* ---------- Carrito y recomendación ---------- */
function Cart({ cart, setQty, methods, bankPromos }) {
  const items = Object.values(cart);
  const units = items.reduce((a, i) => a + i.qty, 0);
  const [day, setDay] = useState(new Date().getDay());
  const result = useMemo(() => recommend(items, bankPromos, methods, day), [cart, bankPromos, methods, day]);
  const list = useRef();
  useEffect(() => {
    if (list.current) animateIn(list.current.children, { x: -12, step: 60 });
  }, [result]);

  if (!items.length) return html`<section class="panel empty-cart">
    <div class="big">🛒</div><h1>Tu carrito está vacío</h1>
    <p class="lead">Agregá productos desde el catálogo y te decimos dónde te conviene comprarlos.</p>
    <a class="cta" href="#/">Ir al catálogo</a></section>`;

  const best = result[0];
  const tied = result.filter((r) => Math.abs(r.comparable - best.comparable) < 1);
  return html`<section class="cart">
    <div class="items panel">
      <h1>Tu carrito <small>${units} ${units === 1 ? "unidad" : "unidades"}</small></h1>
      <ul class="lines">${items.map(({ product, qty }) => html`<li key=${product.id}>
        <span class="name">${product.name}</span>
        <div class="stepper small"><button onClick=${() => setQty(product, qty - 1)}>−</button><span>${qty}</span><button onClick=${() => setQty(product, qty + 1)}>+</button></div>
      </li>`)}</ul>
      ${!methods.length ? html`<p class="hint">Tip: <a href="#/perfil">cargá tus bancos y billeteras</a> para sumar descuentos bancarios.</p>` : null}
    </div>
    <div class="reco">
      <div class="daypick">Comprando el
        <select value=${day} onChange=${(e) => setDay(+e.target.value)}>${DAY_NAMES.map((d, i) => html`<option value=${i}>${d}${i === new Date().getDay() ? " (hoy)" : ""}</option>`)}</select>
      </div>
      <div class="winner" style=${{ "--c": best.chain.color }}>
        <p class="kicker">${tied.length > 1 ? "Empate: sale lo mismo en" : "Te conviene comprar en"}</p>
        <h2>${(tied.length > 1 ? tied : [best]).map((r) => html`<span class="wl"><${ChainLogo} chain=${r.chain} size=${40} />${r.chain.name}</span>`)}</h2>
        <p class="total">${money(best.total)}</p>
        ${best.storeSavings > 0 ? html`<p class="save">Ahorrás ${money(best.storeSavings)} con promos de la tienda</p>` : null}
        ${best.bank ? html`<p class="save">${[...best.bank.promo.issuers, ...best.bank.promo.networks].slice(0, 3).map((n) => html`<${PayLogo} name=${n} size=${20} />`)} y ${money(best.bank.saving)} con ${best.bank.promo.issuers.join(" / ") || "tu medio de pago"} (${best.bank.promo.discount_pct}%${best.bank.promo.cap_amount ? `, tope ${money(best.bank.promo.cap_amount)}` : ""})</p>` : null}
        ${best.bestDay && best.bestDay.day !== day && best.bestDay.saving > (best.bank?.saving ?? 0) ? html`<p class="tipday">Si esperás al ${DAY_NAMES[best.bestDay.day]} ahorrás ${money(best.bestDay.saving - (best.bank?.saving ?? 0))} más.</p>` : null}
        ${best.missing.length ? html`<div class="excl-box"><b>Ojo:</b> ${best.chain.name} no tiene ${best.missing.length === 1 ? "este producto" : "estos productos"}:
          <ul>${best.missing.map((p) => html`<li>${p.name} <small>(en ${CHAINS.filter((c) => p.offers[c.id]).map((c) => c.name).join(", ")})</small></li>`)}</ul></div>` : null}
      </div>
      <ol class="ranking" ref=${list}>${result.map((r, i) => html`<li key=${r.chain.id}>
        <span class="pos">${i + 1}</span><${ChainLogo} chain=${r.chain} size=${24} />
        <span class="cn">${r.chain.name}${r.missing.length ? html`<small> · faltan ${r.missing.length}</small>` : null}</span>
        <span class="ct">${money(r.total)}</span>
        ${r.comparable - best.comparable >= 1 ? html`<span class="diff">+${money(r.comparable - best.comparable)}</span>` : html`<span class="diff best">mejor</span>`}
      </li>`)}</ol>
      <p class="fine">Los reintegros bancarios son estimados y dependen de las condiciones de cada promo. Los productos que una cadena no tiene se comparan a precio promedio.</p>
    </div>
  </section>`;
}

/* ---------- App ---------- */
function App() {
  const route = useHashRoute();
  const [categories, setCategories] = useState([]);
  const [bankPromos, setBankPromos] = useState([]);
  const [cart, setCart] = useState(() => store.load("pc_cart", {}));
  const [methods, setMethodsState] = useState(() => store.load("pc_methods", []));
  const [search, setSearch] = useState("");
  const badge = useRef();

  useEffect(() => {
    fetchCategories().then(setCategories).catch(() => {});
    fetchBankPromos().then(setBankPromos).catch(() => {});
    // El carrito guardado tiene los precios del día en que se agregó: los actualizamos con los de hoy.
    const ids = Object.keys(store.load("pc_cart", {}));
    if (ids.length) fetchByIds(ids).then((rows) => setCart((c) => {
      const next = { ...c };
      for (const p of rows) if (next[p.id]) next[p.id] = { ...next[p.id], product: p };
      store.save("pc_cart", next);
      return next;
    })).catch(() => {});
  }, []);
  const onSearch = (v) => { setSearch(v); if (route !== "/" && v) location.hash = "/"; };
  const setMethods = (m) => { setMethodsState(m); store.save("pc_methods", m); };
  const setQty = (product, qty) => {
    setCart((c) => {
      const next = { ...c };
      if (qty <= 0) delete next[product.id]; else next[product.id] = { product, qty };
      store.save("pc_cart", next);
      return next;
    });
    bump(badge.current);
  };
  const units = Object.values(cart).reduce((a, i) => a + i.qty, 0);
  // Desde "Armá tu lista": reemplaza el carrito por el del supermercado elegido.
  const addMany = (lines) => {
    const next = Object.fromEntries(lines.map(({ product, qty }) => [product.id, { product, qty }]));
    setCart(next);
    store.save("pc_cart", next);
    location.hash = "/carrito";
  };

  return html`<div class="shell">
    <header class="top">
      <a class="logo" href="#/"><span class="tag">$</span><span class="name">El Precio Correcto</span></a>
      <input class="search" type="search" aria-label="Buscar productos" placeholder="Buscá un producto: leche, Coca-Cola, yerba…"
        value=${search} onInput=${(e) => onSearch(e.target.value)} />
      <nav>
        <a href="#/" class=${route === "/" ? "on" : ""}>Catálogo</a>
        <a href="#/lista" class=${route === "/lista" ? "on" : ""}>Mi lista</a>
        <a href="#/perfil" class=${route === "/perfil" ? "on" : ""}>Mis bancos${methods.length ? html` <small>${methods.length}</small>` : null}</a>
        <a href="#/carrito" class=${"cartlink" + (route === "/carrito" ? " on" : "")}>Carrito <span class="badge" ref=${badge}>${units}</span></a>
      </nav>
    </header>
    <main>
      ${route === "/perfil" ? html`<${Profile} methods=${methods} setMethods=${setMethods} />`
        : route === "/lista" ? html`<${ListBuilder} ChainLogo=${ChainLogo} bankPromos=${bankPromos} methods=${methods} addToCart=${addMany} />`
        : route === "/carrito" ? html`<${Cart} cart=${cart} setQty=${setQty} methods=${methods} bankPromos=${bankPromos} />`
        : html`<${Catalog} search=${search} categories=${categories} cart=${cart} setQty=${setQty} bankPromos=${bankPromos} methods=${methods} />`}
    </main>
    <footer class="foot">Precios relevados de las webs de cada cadena. Pueden variar por sucursal. Proyecto independiente, sin relación con las cadenas.</footer>
  </div>`;
}

render(html`<${App} />`, document.getElementById("app"));
