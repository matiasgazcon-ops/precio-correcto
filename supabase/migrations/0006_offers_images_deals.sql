-- Agrega foto del producto y métricas para la sección "Mejores ofertas".
-- image_url: primera foto disponible (preferencia disco, jumbo, carrefour, dia, coto).
-- min_price / spread_pct: cuánto más barato está el precio mínimo frente al promedio.
-- promo_chains: en cuántas cadenas tiene una promo de tienda publicada.
-- create or replace: las columnas nuevas van al final, así no hay que borrar la vista.
create or replace view product_offers with (security_invoker = true) as
with cur as (
  select distinct on (s.listing_id) s.listing_id, s.price, s.promo_text, s.collected_at
  from price_snapshots s
  order by s.listing_id, s.collected_at desc
), per_chain as (
  select distinct on (l.product_id, l.chain_id)
    l.product_id, l.chain_id, l.url, l.chain_category, l.image_url, cur.price, cur.promo_text, cur.collected_at,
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
  max(o.collected_at) as updated_at,
  (array_agg(o.image_url order by o.pref) filter (where o.image_url is not null))[1] as image_url,
  min(o.price) as min_price,
  round(case when avg(o.price) > 0 then (1 - min(o.price) / avg(o.price)) * 100 else 0 end, 1) as spread_pct,
  count(*) filter (where o.promo_text is not null and o.promo_text <> '') as promo_chains
from products p join per_chain o on o.product_id = p.id
group by p.id;

