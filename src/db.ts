import pg from "pg";

/** Conexión a Postgres (Supabase). DATABASE_URL viene de un secreto, nunca del código. */
export function connect() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Falta la variable DATABASE_URL");
  const ssl = /localhost|127\.0\.0\.1/.test(url) ? undefined : { rejectUnauthorized: false };
  return new pg.Pool({ connectionString: url, ssl, max: 3 });
}

export async function startRun(db: pg.Pool, kind: "prices" | "bank_promos", chainId: string) {
  const r = await db.query<{ id: string }>(
    "insert into collection_runs (kind, chain_id) values ($1, $2) returning id", [kind, chainId]);
  return r.rows[0].id;
}

export async function finishRun(db: pg.Pool, runId: string, status: "ok" | "partial" | "failed", items: number, error?: string) {
  await db.query(
    "update collection_runs set finished_at = now(), status = $2, items = $3, error = $4 where id = $1",
    [runId, status, items, error ?? null]);
}
