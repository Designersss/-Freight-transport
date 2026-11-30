-- MOVARO initial categories approved 2026-11-30.
-- Independently adapted common equipment names; CPV is a reference only.
-- https://eur-lex.europa.eu/eli/reg/2008/213/oj
BEGIN;

INSERT INTO equipment_categories (id, name_ru, name_en) VALUES
  ('71e20ac0-0732-4c80-8c00-000000000001', 'Экскаватор', 'Excavator'),
  ('71e20ac0-0732-4c80-8c00-000000000002', 'Экскаватор-погрузчик', 'Backhoe loader'),
  ('71e20ac0-0732-4c80-8c00-000000000003', 'Мини-экскаватор', 'Mini excavator'),
  ('71e20ac0-0732-4c80-8c00-000000000004', 'Автокран', 'Mobile crane'),
  ('71e20ac0-0732-4c80-8c00-000000000005', 'Манипулятор', 'Truck-mounted loader crane'),
  ('71e20ac0-0732-4c80-8c00-000000000006', 'Самосвал', 'Dump truck'),
  ('71e20ac0-0732-4c80-8c00-000000000007', 'Бульдозер', 'Bulldozer'),
  ('71e20ac0-0732-4c80-8c00-000000000008', 'Трактор', 'Tractor'),
  ('71e20ac0-0732-4c80-8c00-000000000009', 'Фронтальный погрузчик', 'Wheel loader'),
  ('71e20ac0-0732-4c80-8c00-000000000010', 'Автовышка', 'Truck-mounted aerial platform'),
  ('71e20ac0-0732-4c80-8c00-000000000011', 'Автогрейдер', 'Motor grader'),
  ('71e20ac0-0732-4c80-8c00-000000000012', 'Дорожный каток', 'Road roller'),
  ('71e20ac0-0732-4c80-8c00-000000000013', 'Бетононасос', 'Concrete pump'),
  ('71e20ac0-0732-4c80-8c00-000000000014', 'Автобетоносмеситель', 'Concrete mixer truck'),
  ('71e20ac0-0732-4c80-8c00-000000000015', 'Вилочный погрузчик', 'Forklift'),
  ('71e20ac0-0732-4c80-8c00-000000000016', 'Трал', 'Low-bed trailer');

COMMIT;
