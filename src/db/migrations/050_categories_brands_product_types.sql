-- AI Engine API - Categories, Brands and product types
-- Migration: 050_categories_brands_product_types.sql
-- Description: Category / Brand / product type tables, seed data (TVs, Tech) and nullable
--              classification columns on products (idempotent: the runner re-runs every file)

CREATE TABLE IF NOT EXISTS categories (
  id SERIAL PRIMARY KEY,
  slug VARCHAR(100) NOT NULL UNIQUE,
  name VARCHAR(100) NOT NULL,
  position INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS brands (
  id SERIAL PRIMARY KEY,
  slug VARCHAR(100) NOT NULL UNIQUE,
  name VARCHAR(100) NOT NULL
);

CREATE TABLE IF NOT EXISTS product_types (
  id SERIAL PRIMARY KEY,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  slug VARCHAR(100) NOT NULL,
  name VARCHAR(100) NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  UNIQUE (category_id, slug)
);

-- The leading Brands offered as filters inside a Category (a Brand can appear in several).
CREATE TABLE IF NOT EXISTS category_brands (
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  brand_id INTEGER NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  PRIMARY KEY (category_id, brand_id)
);

-- Existing Products stay valid: all three are nullable.
ALTER TABLE products ADD COLUMN IF NOT EXISTS category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL;
ALTER TABLE products ADD COLUMN IF NOT EXISTS brand_id INTEGER REFERENCES brands(id) ON DELETE SET NULL;
ALTER TABLE products ADD COLUMN IF NOT EXISTS product_type_id INTEGER REFERENCES product_types(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);

-- Seed
INSERT INTO categories (slug, name, position) VALUES
  ('tvs', 'TVs', 1),
  ('tech', 'Tech', 2)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO brands (slug, name) VALUES
  ('samsung', 'Samsung'), ('lg', 'LG'), ('sony', 'Sony'), ('tcl', 'TCL'), ('hisense', 'Hisense'),
  ('apple', 'Apple'), ('dell', 'Dell'), ('hp', 'HP'), ('lenovo', 'Lenovo'), ('asus', 'ASUS'),
  ('google', 'Google'), ('microsoft', 'Microsoft')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO product_types (category_id, slug, name, position)
SELECT c.id, t.slug, t.name, t.position
FROM (VALUES
  ('tvs', 'tvs', 'TVs', 1),
  ('tech', 'laptops', 'Laptops', 1),
  ('tech', 'smartphones', 'Smartphones', 2)
) AS t(category, slug, name, position)
JOIN categories c ON c.slug = t.category
ON CONFLICT (category_id, slug) DO NOTHING;

INSERT INTO category_brands (category_id, brand_id)
SELECT c.id, b.id
FROM (VALUES
  ('tvs', 'samsung'), ('tvs', 'lg'), ('tvs', 'sony'), ('tvs', 'tcl'), ('tvs', 'hisense'),
  ('tech', 'apple'), ('tech', 'samsung'), ('tech', 'google'), ('tech', 'dell'), ('tech', 'hp'),
  ('tech', 'lenovo'), ('tech', 'asus'), ('tech', 'microsoft')
) AS cb(category, brand)
JOIN categories c ON c.slug = cb.category
JOIN brands b ON b.slug = cb.brand
ON CONFLICT DO NOTHING;
