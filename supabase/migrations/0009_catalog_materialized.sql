-- Requiere la extensión pg_trgm (en Supabase: create extension pg_trgm with schema extensions).
-- Catálogo precalculado: la vista product_offers se recalcula en cada consulta, lo que con el catálogo
-- completo (decenas de miles de productos) es lento. Estas tablas precalculadas se refrescan después de
-- cada corrida de precios con refresh_catalog().
create materialized view if not exists catalog as select * from product_offers;
create unique index if not exists catalog_id on catalog (id);
create index if not exists catalog_cat on catalog (category, subcategory);
create index if not exists catalog_order on catalog (chain_count desc, name);
create index if not exists catalog_spread on catalog (spread_pct desc) where chain_count >= 3;
create index if not exists catalog_promo on catalog (promo_chains desc, chain_count desc);
create index if not exists catalog_attrs on catalog using gin (attributes);
create index if not exists catalog_name_trgm on catalog using gin (name gin_trgm_ops) -- en Supabase: extensions.gin_trgm_ops;

create materialized view if not exists catalog_categories as
select category, subcategory, count(*)::int as products from catalog where category <> '' group by 1, 2;
create unique index if not exists catalog_categories_pk on catalog_categories (category, subcategory);

-- Valores de cada atributo por categoría, para los filtros del catálogo.
create materialized view if not exists catalog_facets as
with a as (
  select category, subcategory, kv.key, kv.value #>> '{}' as value
  from catalog, jsonb_each(attributes) kv
  where kv.key in ('marca', 'tipo', 'contenido', 'envase', 'talle', 'color') and category <> ''
  union all
  select category, subcategory, 'variantes', v #>> '{}'
  from catalog, jsonb_array_elements(coalesce(attributes->'variantes', '[]')) v
  where category <> ''
)
select category, subcategory, key, value, count(*)::int as products from a group by 1, 2, 3, 4;
create unique index if not exists catalog_facets_pk on catalog_facets (category, subcategory, key, value);

grant select on catalog, catalog_categories, catalog_facets to anon, authenticated;

create or replace function refresh_catalog() returns void language plpgsql security definer set search_path = public as $$
begin
  refresh materialized view concurrently catalog;
  refresh materialized view concurrently catalog_categories;
  refresh materialized view concurrently catalog_facets;
end $$;
revoke all on function refresh_catalog() from public, anon, authenticated;
