# El Precio Correcto

Comparador de precios y promociones de supermercados de CABA y alrededores (Coto, Disco, Jumbo, Carrefour y Dia).
Le dice a cada persona en qué cadena le conviene comprar su carrito, teniendo en cuenta las promos de la tienda
y las de sus bancos, tarjetas y billeteras.

## Cómo está armado

| Parte | Qué hace | Dónde |
|---|---|---|
| Base de datos | Productos (únicos por código de barras), publicaciones por cadena, historial de precios, promos bancarias | Supabase (Postgres), `supabase/migrations/` |
| Recolector de precios | Recorre el catálogo de cada cadena y guarda solo los precios que cambiaron | `src/run-prices.ts`, `src/collectors/` |
| Recolector de promos | Lee las promos bancarias y las convierte en "fichas" estándar para revisar | `src/run-promos.ts`, `src/promos/` |
| Programación | Precios 2 veces por día (7 y 15 h), promos 1 vez (6 h) | `.github/workflows/collect.yml` |

## Correr en tu compu

```bash
npm install
export DATABASE_URL="postgresql://..."   # cadena de conexión de Supabase (Project Settings > Database)
npm run prices -- coto --max=500          # una cadena, con límite, para probar
npm run prices                            # las 5 cadenas, catálogo completo
npm run promos
npm test                                  # prueba del lector de promos de Dia con una página guardada
```

## Configuración en GitHub

En *Settings > Secrets and variables > Actions*, crear el secreto `DATABASE_URL` con la cadena de conexión
de Supabase (usar la del "Session pooler"). Después se puede correr a mano desde *Actions > Recolectores > Run workflow*.

## Estado de cada cadena

| Cadena | Precios | Promos bancarias |
|---|---|---|
| Coto | Funciona | Pendiente (la página se arma con JavaScript) |
| Disco, Jumbo, Carrefour, Dia | Funciona (probado con Bebidas) | Dia: funciona (lee las tarjetas de su página); resto pendiente |

## Nota legal

Disco, Jumbo, Carrefour y Dia bloquean a robots que se identifican como tales. Por decisión del equipo
(diciembre 2026) el recolector se identifica como un navegador común (`src/http.ts`). Antes de lanzar al público hay que
revisar los términos de uso de cada sitio y, idealmente, conseguir permiso o un acceso oficial a los datos.
