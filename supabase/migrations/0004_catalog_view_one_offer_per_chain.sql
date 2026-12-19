-- Una cadena puede publicar el mismo código de barras con varios ids (ej. packs).
-- Nos quedamos con la oferta más barata de cada cadena para cada producto.
drop view product_offers;
create view product_offers with (security_invoker = true) as
with cur as (
  select distinct on (s.listing_id) s.listing_id, s.price, s.promo_text, s.collected_at
  from price_snapshots s
  order by s.listing_id, s.collected_at desc
), per_chain as (
  select distinct on (l.product_id, l.chain_id)
    l.product_id, l.chain_id, l.url, l.chain_category, cur.price, cur.promo_text, cur.collected_at,
    array_position(array['disco','jumbo','carrefour','dia','coto'], l.chain_id) as pref
  from listings l join cur on cur.listing_id = l.id
  where l.is_active and l.product_id is not null
  order by l.product_id, l.chain_id, cur.price
)
select
  p.id, p.ean, p.name, p.brand,
  split_part((array_agg(o.chain_category order by o.pref))[1], '/', 2) as category,
  split_part((array_agg(o.chain_category order by o.pref))[1], '/', 3) as subcategory,
  jsonb_object_agg(o.chain_id, jsonb_build_object('price', o.price, 'promo', o.promo_text, 'url', o.url)) as offers,
  round(avg(o.price), 2) as avg_price,
  count(*) as chain_count,
  max(o.collected_at) as updated_at
from products p join per_chain o on o.product_id = p.id
group by p.id;
