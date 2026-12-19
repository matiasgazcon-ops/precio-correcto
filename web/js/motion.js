// Animaciones con la Web Animations API del navegador (sin librerías).
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const spring = "cubic-bezier(.34,1.56,.64,1)";

/** Entrada escalonada: cada elemento aparece un poco después del anterior. */
export function animateIn(elements, { x = 0, y = 0, step = 40, duration = 420 } = {}) {
  if (reduced()) return;
  [...elements].forEach((el, i) => {
    el.animate(
      [{ opacity: 0, transform: `translate(${x}px, ${y}px) scale(.98)` }, { opacity: 1, transform: "none" }],
      { duration, delay: Math.min(i, 20) * step, easing: spring, fill: "backwards" },
    );
  });
}

/** Pequeño "salto" (ej. el contador del carrito al agregar un producto). */
export function bump(el) {
  if (!el || reduced()) return;
  el.animate([{ transform: "scale(1)" }, { transform: "scale(1.4)" }, { transform: "scale(1)" }], { duration: 380, easing: spring });
}
