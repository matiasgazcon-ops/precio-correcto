-- Endurecimiento de seguridad (revisión QA 2026-12-19).
-- La web es de solo lectura: el público (anon) y usuarios logueados (authenticated) no necesitan escribir nada.
-- Hoy la seguridad por filas (RLS) ya bloquea las escrituras, pero quitamos también los permisos de base
-- (defensa en profundidad: si algún día se agrega una política mal escrita, igual no se puede escribir).

revoke insert, update, delete, truncate, references, trigger
  on all tables in schema public from anon, authenticated;

-- Lo mismo para tablas que se creen en el futuro.
alter default privileges in schema public
  revoke insert, update, delete, truncate, references, trigger on tables from anon, authenticated;

-- El registro de corridas de los recolectores es interno: nadie de afuera lo lee.
revoke select on collection_runs from anon, authenticated;

-- Funciones internas que el público no necesita llamar.
revoke execute on function extract_product_attributes(text, text) from anon, authenticated, public;
revoke execute on function products_set_attributes() from anon, authenticated, public;

-- Pendiente: borrar tmp_seed_import(text, text, jsonb) (función temporal de la carga inicial) cuando termine
-- la carga de Disco. Ya no la puede ejecutar el público (anon/authenticated).
