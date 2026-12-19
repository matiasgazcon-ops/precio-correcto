-- Tipo de beneficio (descuento o cuotas sin interés) y público (general o grupos especiales, fuera del MVP)
alter table bank_promotions
  add column kind     text not null default 'discount' check (kind in ('discount', 'installments')),
  add column audience text not null default 'general'  check (audience in ('general', 'special'));
