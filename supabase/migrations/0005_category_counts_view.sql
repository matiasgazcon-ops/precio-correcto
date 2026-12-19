-- Conteo de productos por categoría y subcategoría para el menú del catálogo.
create view category_counts with (security_invoker = true) as
select category, subcategory, count(*)::int as products
from product_offers
where category <> ''
group by 1, 2;
