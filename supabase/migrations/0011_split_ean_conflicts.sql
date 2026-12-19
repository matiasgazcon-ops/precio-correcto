-- Algunas cadenas reusan códigos de barras (EAN) para productos que no tienen nada que ver
-- (ej. un yogur Quimya en Jumbo/Disco y un taladro Daihatsu en Carrefour con el mismo EAN).
-- Como el producto es único por EAN, quedaban unidos: nombre de uno, foto de otro, precios mezclados.
-- Esta migración detecta esos casos por nombre y los separa en productos propios.

-- Palabras "significativas" de un nombre (sin tildes, sin palabras de relleno ni unidades).
create or replace function name_tokens(t text) returns text[] language sql immutable as $$
  select coalesce(array_agg(distinct w), '{}')
  from regexp_split_to_table(lower(translate(coalesce(t, ''), 'áéíóúüñÁÉÍÓÚÜÑ', 'aeiouunaeiouun')), '[^a-z]+') w
  where length(w) >= 3
    and w not in ('con','sin','para','los','las','del','por','una','uno','unidad','unidades','und','grs','grm',
                  'gramos','ltr','lts','litro','litros','pack','caja','bot','paq','the','and')
$$;

-- ¿Pueden ser el mismo producto? Comparten alguna palabra (o una es abreviatura de la otra: "galle" / "galletitas").
create or replace function names_compatible(a text, b text) returns boolean language sql immutable as $$
  select cardinality(name_tokens(a)) = 0 or cardinality(name_tokens(b)) = 0 or exists (
    select 1 from unnest(name_tokens(a)) x, unnest(name_tokens(b)) y
    where x = y or (least(length(x), length(y)) >= 4 and (x like y || '%' or y like x || '%')))
$$;

-- Un listing separado queda marcado y el recolector ya no lo vuelve a unir al producto del EAN.
alter table listings add column if not exists ean_conflict boolean not null default false;

create or replace function listings_keep_split() returns trigger language plpgsql as $$
begin
  if old.ean_conflict then
    new.product_id := old.product_id;
    new.ean_conflict := true;
  end if;
  return new;
end $$;

create or replace trigger trg_listings_keep_split before update on listings
for each row execute function listings_keep_split();

-- Separa los listings que no coinciden con el resto de su producto. Devuelve cuántos movió.
-- Por cada producto elige un "ancla" (el listing que más coincide con los demás); los que no coinciden
-- con el ancla pasan a un producto nuevo (sin EAN), agrupados entre sí si coinciden.
create or replace function split_ean_conflicts() returns int language plpgsql security definer set search_path = public as $$
declare
  r record;
  target bigint;
  moved int := 0;
begin
  create temp table if not exists _created (orig bigint, product_id bigint, name text) on commit drop;
  truncate _created;
  for r in
    with l as (
      select id, product_id, coalesce(name, '') || ' ' || coalesce(brand, '') as txt, name, brand, image_url
      from listings
      where product_id in (select product_id from listings where product_id is not null and not ean_conflict
                           group by 1 having count(*) > 1)
        and not ean_conflict
    ), pairs as (
      select a.id aid, b.id bid, a.product_id, names_compatible(a.txt, b.txt) ok
      from l a join l b on a.product_id = b.product_id and a.id <> b.id
    ), score as (
      select aid, product_id, count(*) filter (where ok) s from pairs group by 1, 2
    ), anchor as (
      select distinct on (product_id) product_id, aid from score order by product_id, s desc, aid
    )
    select lb.id, lb.product_id, lb.name, lb.brand, lb.image_url, lb.txt, la.name as anchor_name,
           la.brand as anchor_brand, la.image_url as anchor_image
    from pairs p
    join anchor an on an.product_id = p.product_id and an.aid = p.aid
    join l la on la.id = p.aid
    join l lb on lb.id = p.bid
    where not p.ok
    order by lb.product_id, lb.id
  loop
    -- El producto toma el nombre del ancla si el suyo era el del listing que se va.
    update products set name = r.anchor_name, brand = r.anchor_brand,
           image_url = coalesce(r.anchor_image, image_url), updated_at = now()
    where id = r.product_id
      and not names_compatible(name || ' ' || coalesce(brand, ''), r.anchor_name || ' ' || coalesce(r.anchor_brand, ''));

    select c.product_id into target from _created c
    where c.orig = r.product_id and names_compatible(c.name, r.txt) limit 1;
    if target is null then
      insert into products (ean, name, brand, image_url) values (null, r.name, r.brand, r.image_url)
      returning id into target;
      insert into _created values (r.product_id, target, r.txt);
    end if;
    update listings set product_id = target, ean_conflict = true where id = r.id;
    moved := moved + 1;
  end loop;
  return moved;
end $$;
revoke all on function split_ean_conflicts() from public, anon, authenticated;
revoke execute on function name_tokens(text), names_compatible(text, text), listings_keep_split() from public, anon, authenticated;

-- Cada vez que se recalcula el catálogo (después de cada corrida de precios), primero se separan los nuevos casos.
create or replace function refresh_catalog() returns void language plpgsql security definer set search_path = public as $$
begin
  perform split_ean_conflicts();
  refresh materialized view concurrently catalog;
  refresh materialized view concurrently catalog_categories;
  refresh materialized view concurrently catalog_facets;
end $$;
revoke all on function refresh_catalog() from public, anon, authenticated;
