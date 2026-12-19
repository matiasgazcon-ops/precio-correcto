-- Atributos de cada producto separados del nombre, para filtrar y, más adelante, clasificar.
-- Ej: "Agua Mineral Villavicencio Extra Calcio Botella 2 L" ->
--   {"tipo":"Agua Mineral","marca":"Villavicencio","contenido":"2 L","envase":"Botella","variantes":["Extra Calcio"]}
-- Es una primera versión por reglas (palabras y medidas del nombre). Se recalcula sola cuando cambia el nombre.

create or replace function extract_product_attributes(p_name text, p_brand text)
returns jsonb language plpgsql immutable as $$
declare
  s text := ' ' || regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g') || ' ';
  low text;
  m text[];
  talle text; color text; before text; after text;
  qty numeric; unit text; contenido text; pack int; envase text; tipo text; marca text;
  variantes text[] := '{}';
  phrase text;
  known text[] := array['sin gas','con gas','gasificada','baja en sodio','bajo en sodio','extra calcio','con calcio','sin azucar','sin azúcar',
    'sin tacc','sin sal','light','zero','diet','descremada','descremado','semidescremada','entera','deslactosada','integral','organico','orgánico','orgánica',
    'sin alcohol','retornable','descartable','tinto','blanco','rosado','malbec','cabernet sauvignon','cabernet','merlot','chardonnay','torrontés','torrontes','blend',
    'rubia','negra','roja','ipa','apa','lager','stout','porter','amber','golden','honey','scotch','pilsen','session ipa','dorada','original','clásico','clasico','clásica','clasica','naranja','limón','limon','pomelo','manzana','frutilla','durazno','multifruta',
    'vainilla','chocolate','dulce de leche','frutos rojos','menta','tropical','cola'];
  envases text[] := array['botella','lata','latas','pack','caja','sachet','doypack','frasco','bidon','bidón','tetra','tetrabrik','pote','pouch','bolsa','paquete','paq','sobre','vidrio','pet'];
  w text;
begin
  -- Contenido: número + unidad (500 ml, 1.5 L, 2 Lts, 900 Cc, 550 Grm, 1 Kg)
  m := regexp_match(s, '(?i)\s(?:x\s?)?(\d+(?:[.,]\d+)?)\s*(ml|cc|c3|cm3|cmq|cm³|l|lt|lts|ltr|litro|litros|g|gr|grs|grm|grms|gramos|kg|kgs|kilo|kilos)\.?(?=\s|$)');
  if m is not null then
    qty := replace(m[1], ',', '.')::numeric;
    unit := lower(m[2]);
    unit := case when unit in ('ml','cc','c3','cm3','cmq','cm³') then 'ml' when unit in ('l','lt','lts','ltr','litro','litros') then 'L'
                 when unit in ('kg','kgs','kilo','kilos') then 'kg' else 'g' end;
    if unit = 'ml' and qty >= 1000 then qty := qty / 1000; unit := 'L'; end if;
    if unit = 'g' and qty >= 1000 then qty := qty / 1000; unit := 'kg'; end if;
    contenido := replace(trim_scale(round(qty, 2))::text, '.', ',') || ' ' || unit;
    s := regexp_replace(s, '(?i)\s(?:x\s?)?' || m[1] || '\s*' || m[2] || '\.?(?=\s|$)', ' ');
  elsif s ~* '\sx\s?kg(\s|$)' then
    contenido := 'por kg';
    s := regexp_replace(s, '(?i)\sx\s?kg(?=\s|$)', ' ');
  end if;

  -- Pack: x6, x 12, 6 unidades, 3u
  m := regexp_match(s, '(?i)\s(?:x\s?(\d+)|(\d+)\s?(?:u|un|unid|unidades|unidad))\.?(?=\s|$)');
  if m is not null and s !~* '\d\s*x\s*\d+\s*x' then
    pack := coalesce(m[1], m[2])::int;
    s := regexp_replace(s, '(?i)\s(?:x\s?' || coalesce(m[1], '') || '|' || coalesce(m[2], '') || '\s?(?:u|un|unid|unidades|unidad))\.?(?=\s|$)', ' ');
  end if;

  -- Talle y color (ropa y calzado)
  m := regexp_match(s, '(?i)\stalle\s(\S+)');
  if m is not null then
    talle := upper(m[1]);
    s := regexp_replace(s, '(?i)\stalle\s\S+', ' ');
  end if;
  if talle is not null or s ~* '\s(remera|pantalon|pantalón|buzo|sandalia|ojota|zapatilla|campera|medias?|toalla|sabana|sábana)\s' then
    m := regexp_match(s, '(?i)\s(negro|negra|blanco|blanca|gris|beige|celeste|azul|rojo|roja|verde|rosa|amarillo|marron|marrón|bordo|violeta|natural|melange|surtido)(?=\s|$)');
    if m is not null then
      color := initcap(lower(m[1]));
      s := regexp_replace(s, '(?i)\s' || m[1] || '(?=\s|$)', ' ');
    end if;
  end if;

  -- Marca: la que trae la cadena, sacada del nombre
  if coalesce(p_brand, '') <> '' then
    marca := initcap(lower(trim(p_brand)));
    s := regexp_replace(s, '(?i)\s' || regexp_replace(trim(p_brand), '([.^$*+?()\[\]{}|\\])', '\\\1', 'g') || '(?=\s|$)', ' § ');
  end if;

  -- Envase
  foreach w in array envases loop
    if s ~* ('\s' || w || '(?=\s|$)') then
      envase := coalesce(envase, initcap(case when w in ('latas') then 'lata' when w = 'paq' then 'paquete' else w end));
      s := regexp_replace(s, '(?i)\s' || w || '(?=\s|$)', ' ');
    end if;
  end loop;

  -- Variantes conocidas (sin gas, extra calcio, light, malbec...)
  low := lower(s);
  foreach phrase in array known loop
    if low ~ ('\s' || phrase || '(?=\s|$)') then
      variantes := variantes || initcap(phrase);
      s := regexp_replace(s, '(?i)\s' || phrase || '(?=\s|$)', ' ', 'g');
      low := lower(s);
    end if;
  end loop;

  -- Tipo: lo que va antes de la marca (ej. "Vino Tinto Malbec [Lunta]" -> "Vino" tras sacar variantes),
  -- o las 2 primeras palabras si la marca no está en el nombre. El resto queda como "detalle".
  s := regexp_replace(s, '\s(de|del|con|para|en|y|x|c/|\.+)(?=\s|$)', ' ', 'gi');
  s := trim(regexp_replace(s, '\s+', ' ', 'g'));
  if position('§' in s) > 0 then
    before := trim(replace(split_part(s, '§', 1), '§', ''));
    after := trim(replace(substr(s, position('§' in s) + 1), '§', ''));
  end if;
  if before is not null and before <> '' and cardinality(string_to_array(before, ' ')) <= 4 then
    tipo := before;
  else
    s := trim(regexp_replace(replace(s, '§', ''), '\s+', ' ', 'g'));
    tipo := array_to_string((string_to_array(s, ' '))[1:2], ' ');
    after := array_to_string((string_to_array(s, ' '))[3:], ' ');
  end if;
  tipo := initcap(lower(tipo));
  return jsonb_strip_nulls(jsonb_build_object(
    'tipo', nullif(tipo, ''),
    'marca', marca,
    'contenido', contenido,
    'pack', pack,
    'envase', envase,
    'variantes', case when cardinality(variantes) > 0 then to_jsonb(variantes) end,
    'talle', talle,
    'color', color,
    'detalle', nullif(initcap(lower(trim(after))), '')
  ));
end $$;

alter table products add column if not exists attributes jsonb not null default '{}'::jsonb;

create or replace function products_set_attributes() returns trigger language plpgsql as $$
begin
  new.attributes := extract_product_attributes(new.name, new.brand);
  return new;
end $$;

create or replace trigger trg_products_attributes before insert or update of name, brand on products
for each row execute function products_set_attributes();

update products set attributes = extract_product_attributes(name, brand);
create index if not exists products_attributes_gin on products using gin (attributes);
