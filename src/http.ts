// Disco, Jumbo, Carrefour y Dia responden 429 a user-agents que se declaran bot.
// Decisión del equipo (2026-12-17): identificarse como navegador común. Ver nota legal en el README.
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** GET con reintentos y espera progresiva. Devuelve null si la respuesta sigue fallando. */
export async function fetchWithRetry(url: string, init: RequestInit = {}, retries = 3): Promise<Response | null> {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, { ...init, headers: { "User-Agent": UA, ...(init.headers ?? {}) } });
      if (res.ok) return res;
      if (res.status < 500 && res.status !== 429) return null;
    } catch {
      // error de red: reintentamos
    }
    await sleep(1500 * attempt);
  }
  return null;
}

/**
 * GET de JSON con reintentos que también cubren cortes mientras se lee la respuesta
 * (la conexión puede caerse a mitad del cuerpo, no solo al pedirlo).
 */
export async function fetchJson<T>(url: string, retries = 4): Promise<{ data: T; headers: Headers } | null> {
  for (let attempt = 1; attempt <= retries; attempt++) {
    const res = await fetchWithRetry(url);
    if (!res) return null;
    try {
      return { data: (await res.json()) as T, headers: res.headers };
    } catch {
      await sleep(2000 * attempt);
    }
  }
  return null;
}

export async function getJson<T>(url: string): Promise<T | null> {
  return (await fetchJson<T>(url))?.data ?? null;
}
