// Clave pública de Supabase: solo permite LEER catálogo, precios y promos aprobadas (lo controla la seguridad de la base).
export const SUPABASE_URL = "https://fzhrsprsikzcngeqojav.supabase.co";
export const SUPABASE_KEY = "sb_publishable_-4jUpj7P-0DhWpW2DRCgCA_STq1N7ZP";

// Logos guardados en la biblioteca de medios de Wix.
const W = (id) => `https://static.wixstatic.com/media/3a9d44_${id}~mv2.png`;

export const CHAINS = [
  { id: "coto", name: "Coto", color: "#e4572e", logo: W("e1beaf9db6754d06a5deec7697564126") },
  { id: "disco", name: "Disco", color: "#c0392b", logo: W("2eec79a48380427c9bae0118522267a3") },
  { id: "jumbo", name: "Jumbo", color: "#2e7d32", logo: W("2253310f889d42039d10635db5fe313c") },
  { id: "carrefour", name: "Carrefour", color: "#1565c0", logo: W("7856a5c321de4776b87aefdd845a742a") },
  { id: "dia", name: "Dia", color: "#d81b60", logo: W("abd2fd7f6f2c4266ae9ad29d5f21bfa4") },
];

// Logo de cada banco, billetera o tarjeta. Los que no tienen logo se muestran con sus iniciales.
const PAYMENT_LOGOS = {
  "Banco Nación": W("cf5391180f80495da97645951239df3a"),
  "BNA+": W("cf5391180f80495da97645951239df3a"),
  "Banco Provincia": W("e84caad94b8d44299c1d6c1321547afa"),
  "Cuenta DNI": W("e84caad94b8d44299c1d6c1321547afa"),
  "Banco Ciudad": W("fbdccb11b5c54574b0b9e994086954d1"),
  "Tarjeta BA": W("14cba2b3e0314b0aad9a8bd6af2686e6"),
  "Galicia": W("ba7b580d842d40549ad6d22c84b1dda5"),
  "Santander": W("52322a7a86bc4af6b6824544f7ec857c"),
  "BBVA": W("5e7a570a799b4c35be2778417ef88bd1"),
  "Macro": W("32a1485668874ce8980bfc28b06215de"),
  "ICBC": W("c53bdfabb4be4ae2be9998c71c4b06de"),
  "Patagonia": W("76241df496e348a292be29c12398cd0f"),
  "Supervielle": W("1a63adc48a16492abd41e6afa7f9f755"),
  "HSBC": W("af08d86d1a694bb2b1b4eeb7be5197bc"),
  "Banco del Sol": W("722327bad52946c19fd90b8a856ea91a"),
  "Comafi": W("ada80481135a4a9b87c3178959bd3231"),
  "Hipotecario": W("828eb52718b54220a388d943d511f818"),
  "Mercado Pago": W("dcca7f249ae84e71a2126ee4f7e423be"),
  "MODO": W("8b1eebc88e9640be8621a0d7f84aef5e"),
  "Personal Pay": W("91179afa1beb456b8137a659d3b18f51"),
  "Naranja X": W("dde8356ba4334c17b29a9b9333b56bf3"),
  "Naranja": W("dde8356ba4334c17b29a9b9333b56bf3"),
  "Ualá": W("4220434d216047fa9e1507f856b4bb6a"),
  "Visa": W("7a44737abff44056a3ae64f9da766f6c"),
  "Mastercard": W("083e7305c9f64e12b7fbfcc2518a5f7e"),
  "American Express": W("741b5081644c481881695d3b49f5e837"),
  "Cabal": W("a87b9c0c0b3c42ff9e41f9ea67784624"),
  "Sidecreer": W("c9cad3b4ff2c42a6bec001b9a022ec65"),
};

const norm = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/^banco\s+/, "").trim();
const NORM_LOGOS = Object.fromEntries(Object.entries(PAYMENT_LOGOS).map(([k, v]) => [norm(k), v]));

/** Logo para un nombre de banco/billetera/tarjeta tal como viene en las promos (ej. "Modo", "Banco Galicia"). */
export function paymentLogo(name) {
  const n = norm(name);
  return NORM_LOGOS[n] ?? Object.entries(NORM_LOGOS).find(([k]) => n.includes(k) || k.includes(n))?.[1] ?? null;
}

// Medios de pago que el usuario puede marcar en su perfil (se comparan con el texto de cada promo).
export const PAYMENT_GROUPS = [
  { title: "Bancos", items: ["Banco Nación", "Banco Provincia", "Banco Ciudad", "Galicia", "Santander", "BBVA", "Macro", "ICBC", "Credicoop", "Patagonia", "Supervielle", "HSBC", "Banco Columbia", "Banco del Sol", "Comafi", "Hipotecario"] },
  { title: "Billeteras", items: ["Mercado Pago", "MODO", "Cuenta DNI", "Personal Pay", "Naranja X", "Ualá", "BNA+"] },
  { title: "Tarjetas", items: ["Visa", "Mastercard", "American Express", "Cabal", "Naranja", "Tarjeta BA", "Sidecreer"] },
];
