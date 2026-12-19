-- Vista que usa el front: un renglón por producto con el precio de cada cadena.
-- La categoría sale de la primera cadena que lo tenga, en este orden de preferencia.
create view product_offers with (security_invoker = true) as
with cur as (
  select distinct on (s.listing_id) s.listing_id, s.price, s.promo_text, s.collected_at
  from price_snapshots s
  order by s.listing_id, s.collected_at desc
), offers as (
  select l.product_id, l.chain_id, l.url, l.image_url, l.chain_category, cur.price, cur.promo_text, cur.collected_at,
         array_position(array['disco','jumbo','carrefour','dia','coto'], l.chain_id) as pref
  from listings l join cur on cur.listing_id = l.id
  where l.is_active and l.product_id is not null
)
select
  p.id, p.ean, p.name, p.brand,
  (array_agg(o.image_url order by o.pref) filter (where o.image_url is not null))[1] as image_url,
  split_part((array_agg(o.chain_category order by o.pref))[1], '/', 2) as category,
  split_part((array_agg(o.chain_category order by o.pref))[1], '/', 3) as subcategory,
  jsonb_object_agg(o.chain_id, jsonb_build_object('price', o.price, 'promo', o.promo_text, 'url', o.url)) as offers,
  round(avg(o.price), 2) as avg_price,
  count(*) as chain_count,
  max(o.collected_at) as updated_at
from products p join offers o on o.product_id = p.id
group by p.id;
