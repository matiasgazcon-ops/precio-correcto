import { createHash } from "node:crypto";
import type pg from "pg";
import type { BankPromo } from "./types.js";

const hash = (s: string) => createHash("sha256").update(s.replace(/\s+/g, " ").trim()).digest("hex");

/**
 * Guarda las promos. Si el texto legal ya existía (mismo hash), solo actualiza "visto por última vez":
 * así una promo aprobada no vuelve a revisión. Las nuevas o modificadas quedan "pending" para revisar.
 * Las que vencieron pasan a "expired".
 */
export async function savePromos(db: pg.Pool, chainId: string, promos: BankPromo[]) {
  let created = 0;
  for (const p of promos) {
    const r = await db.query(
      `insert into bank_promotions (chain_id, source_url, source_hash, raw_text, title, kind, audience, issuers, networks,
         card_types, weekdays, channel, discount_pct, cap_amount, cap_period, min_purchase, stackable, valid_from, valid_to,
         status, extracted_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,
         case when $19::date < current_date then 'expired' else 'pending' end, $20)
       on conflict (source_hash) do update set last_seen_at = now()
       returning (xmax = 0) as inserted`,
      [p.chainId, p.sourceUrl, hash(p.rawText), p.rawText, p.title, p.kind, p.audience, p.issuers, p.networks,
       p.cardTypes, p.weekdays, p.channel, p.discountPct, p.capAmount, p.capPeriod, p.minPurchase, p.stackable,
       p.validFrom, p.validTo, p.extractedBy]);
    if (r.rows[0]?.inserted) created++;
  }
  const expired = await db.query(
    `update bank_promotions set status = 'expired'
     where chain_id = $1 and status in ('pending', 'approved') and valid_to < current_date`, [chainId]);
  return { created, expired: expired.rowCount ?? 0 };
}
