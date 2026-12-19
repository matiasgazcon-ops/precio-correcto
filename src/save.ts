import type pg from "pg";
import type { ListingSnapshot } from "./types.js";

const BATCH = 1000;

/**
 * Guarda una corrida de precios:
 * 1. crea o actualiza el producto (único por código de barras),
 * 2. crea o actualiza el listing de la cadena,
 * 3. agrega un snapshot de precio SOLO si cambió el precio o la promo (así la base no crece sin sentido).
 */
export async function saveSnapshots(db: pg.Pool, runId: string, rows: ListingSnapshot[]) {
  let changed = 0;
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = JSON.stringify(rows.slice(i, i + BATCH));
    const client = await db.connect();
    try {
      await client.query("begin");
      await client.query(`
        insert into products (ean, name, brand, image_url)
        select distinct on (ean) ean, name, brand, "imageUrl"
        from jsonb_to_recordset($1::jsonb) as r(ean text, name text, brand text, "imageUrl" text)
        where ean is not null and ean ~ '^[0-9]{8,14}$'
        on conflict (ean) do update set updated_at = now()`, [batch]);

      await client.query(`
        insert into listings (chain_id, chain_sku, product_id, name, brand, ean, url, image_url, chain_category, is_active, last_seen_at)
        select r."chainId", r."chainSku", p.id, r.name, r.brand, r.ean, r.url, r."imageUrl", r."chainCategory", true, now()
        from jsonb_to_recordset($1::jsonb) as r("chainId" text, "chainSku" text, name text, brand text, ean text,
                                                url text, "imageUrl" text, "chainCategory" text)
        left join products p on p.ean = r.ean
        on conflict (chain_id, chain_sku) do update set
          product_id = coalesce(excluded.product_id, listings.product_id),
          name = excluded.name, brand = excluded.brand, ean = excluded.ean, url = excluded.url,
          image_url = excluded.image_url, chain_category = excluded.chain_category,
          is_active = true, last_seen_at = now()`, [batch]);

      const res = await client.query(`
        with incoming as (
          select l.id as listing_id, r.price, r."listPrice" as list_price, r."promoText" as promo_text
          from jsonb_to_recordset($1::jsonb) as r("chainId" text, "chainSku" text, price numeric, "listPrice" numeric, "promoText" text)
          join listings l on l.chain_id = r."chainId" and l.chain_sku = r."chainSku"
        ), last as (
          select distinct on (s.listing_id) s.listing_id, s.price, s.promo_text
          from price_snapshots s join incoming i using (listing_id)
          order by s.listing_id, s.collected_at desc
        )
        insert into price_snapshots (listing_id, run_id, price, list_price, promo_text)
        select i.listing_id, $2, i.price, i.list_price, i.promo_text
        from incoming i left join last on last.listing_id = i.listing_id
        where last.listing_id is null or last.price <> i.price or last.promo_text is distinct from i.promo_text`,
        [batch, runId]);
      changed += res.rowCount ?? 0;
      await client.query("commit");
    } catch (e) {
      await client.query("rollback");
      throw e;
    } finally {
      client.release();
    }
  }
  return changed;
}

/** Marca como inactivos los productos que la cadena dejó de publicar en esta corrida completa. */
export async function deactivateMissing(db: pg.Pool, chainId: string, runStartedAt: Date) {
  const r = await db.query(
    "update listings set is_active = false where chain_id = $1 and is_active and last_seen_at < $2",
    [chainId, runStartedAt]);
  return r.rowCount ?? 0;
}
