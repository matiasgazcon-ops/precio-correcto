-- El Precio Correcto: esquema inicial
-- Idea general: un "producto" es único por código de barras (EAN).
-- Cada cadena publica ese producto como un "listing" con su propio id, y cada
-- corrida del recolector guarda un "snapshot" de precio (así tenemos historial).

create table chains (
  id          text primary key,            -- 'disco', 'jumbo', 'carrefour', 'dia', 'coto'
  name        text not null,
  website     text not null
);

insert into chains (id, name, website) values
  ('disco',     'Disco',     'https://www.disco.com.ar'),
  ('jumbo',     'Jumbo',     'https://www.jumbo.com.ar'),
  ('carrefour', 'Carrefour', 'https://www.carrefour.com.ar'),
  ('dia',       'Dia',       'https://diaonline.supermercadosdia.com.ar'),
  ('coto',      'Coto',      'https://www.coto.com.ar');

-- Categorías propias de la app (árbol). Se mapean desde las de cada cadena.
create table categories (
  id          serial primary key,
  parent_id   int references categories(id),
  name        text not null,
  slug        text not null unique
);

create table products (
  id            bigserial primary key,
  ean           text unique,               -- null para productos sin código de barras (ej. pesables)
  name          text not null,
  brand         text,
  image_url     text,
  category_id   int references categories(id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table listings (
  id                bigserial primary key,
  chain_id          text not null references chains(id),
  chain_sku         text not null,           -- id del producto en la cadena
  product_id        bigint references products(id),
  name              text not null,
  brand             text,
  ean               text,
  url               text,
  image_url         text,
  chain_category    text,                    -- ruta de categoría tal como la publica la cadena
  is_active         boolean not null default true,
  first_seen_at     timestamptz not null default now(),
  last_seen_at      timestamptz not null default now(),
  unique (chain_id, chain_sku)
);
create index listings_product_idx on listings(product_id);
create index listings_ean_idx on listings(ean);

create table collection_runs (
  id            bigserial primary key,
  kind          text not null check (kind in ('prices', 'bank_promos')),
  chain_id      text references chains(id),
  started_at    timestamptz not null default now(),
  finished_at   timestamptz,
  status        text not null default 'running' check (status in ('running', 'ok', 'partial', 'failed')),
  items         int not null default 0,
  error         text
);

create table price_snapshots (
  id            bigserial primary key,
  listing_id    bigint not null references listings(id) on delete cascade,
  run_id        bigint references collection_runs(id),
  collected_at  timestamptz not null default now(),
  price         numeric(12,2) not null,      -- precio de góndola
  list_price    numeric(12,2),               -- precio "antes" si la cadena lo informa
  promo_text    text                         -- promo de tienda tal como la muestra la cadena ("2do al 70%", "6x5")
);
create index price_snapshots_listing_time_idx on price_snapshots(listing_id, collected_at desc);

-- Último precio de cada listing
create view current_prices as
select distinct on (s.listing_id)
  l.id as listing_id, l.chain_id, l.product_id, l.name, l.ean,
  s.price, s.list_price, s.promo_text, s.collected_at
from price_snapshots s
join listings l on l.id = s.listing_id
where l.is_active
order by s.listing_id, s.collected_at desc;

-- Medios de pago que el usuario puede tener (catálogo)
create table payment_methods (
  id          serial primary key,
  kind        text not null check (kind in ('bank_card', 'wallet', 'store_card', 'other')),
  issuer      text not null,                 -- 'Banco Galicia', 'Mercado Pago', 'Cuenta DNI', 'Tarjeta Carrefour'
  network     text,                          -- 'Visa', 'Mastercard', 'Amex', 'Cabal', null para billeteras
  card_type   text check (card_type in ('credit', 'debit', 'prepaid')),
  unique nulls not distinct (issuer, network, card_type)
);

-- Promos bancarias y de medios de pago, como "fichas" estándar
create table bank_promotions (
  id                  bigserial primary key,
  chain_id            text not null references chains(id),
  source_url          text not null,
  source_hash         text not null unique,    -- hash del texto original: si no cambia, no se vuelve a revisar
  raw_text            text not null,
  title               text,
  issuers             text[] not null default '{}', -- bancos o billeteras que aplican
  networks            text[] not null default '{}', -- Visa, Mastercard... (vacío = cualquiera)
  card_types          text[] not null default '{}', -- credit / debit (vacío = cualquiera)
  weekdays            int[]  not null default '{}', -- 0=domingo ... 6=sábado (vacío = todos los días)
  channel             text not null default 'any' check (channel in ('online', 'store', 'any')),
  discount_pct        numeric(5,2),
  cap_amount          numeric(12,2),
  cap_period          text check (cap_period in ('purchase', 'day', 'week', 'month')),
  min_purchase        numeric(12,2),
  stackable           boolean,
  excluded_categories text[] not null default '{}',
  valid_from          date,
  valid_to            date,
  status              text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'expired')),
  extracted_by        text,                    -- 'structured', 'regex', 'ai:<modelo>'
  first_seen_at       timestamptz not null default now(),
  last_seen_at        timestamptz not null default now(),
  reviewed_at         timestamptz
);
create index bank_promotions_chain_status_idx on bank_promotions(chain_id, status);

-- Seguridad: lectura pública de catálogo y precios; escritura solo desde el servidor (service role / conexión directa)
alter table chains            enable row level security;
alter table categories        enable row level security;
alter table products          enable row level security;
alter table listings          enable row level security;
alter table price_snapshots   enable row level security;
alter table collection_runs   enable row level security;
alter table payment_methods   enable row level security;
alter table bank_promotions   enable row level security;

create policy "lectura publica" on chains          for select using (true);
create policy "lectura publica" on categories      for select using (true);
create policy "lectura publica" on products        for select using (true);
create policy "lectura publica" on listings        for select using (true);
create policy "lectura publica" on price_snapshots for select using (true);
create policy "lectura publica" on payment_methods for select using (true);
create policy "solo aprobadas"  on bank_promotions for select using (status = 'approved');

alter view current_prices set (security_invoker = true);
