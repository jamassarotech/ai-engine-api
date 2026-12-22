-- AI Engine API - Video Games Category
-- Migration: 200_video_games_category.sql
-- Description: the third launch Category (Video Games) with its product types (consoles, handhelds,
--              accessories), leading Brands and starter questions. Brands shared with other
--              Categories (Sony, Microsoft, ASUS, Lenovo) are reused, not duplicated.
--              Idempotent: the runner re-runs every file.

INSERT INTO categories (slug, name, position) VALUES ('video-games', 'Video Games', 3)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO brands (slug, name) VALUES
  ('nintendo', 'Nintendo'), ('valve', 'Valve'), ('logitech', 'Logitech'), ('razer', 'Razer')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO product_types (category_id, slug, name, position)
SELECT c.id, t.slug, t.name, t.position
FROM (VALUES
  ('video-games', 'consoles', 'Consoles', 1),
  ('video-games', 'handhelds', 'Handhelds', 2),
  ('video-games', 'accessories', 'Accessories', 3)
) AS t(category, slug, name, position)
JOIN categories c ON c.slug = t.category
ON CONFLICT (category_id, slug) DO NOTHING;

INSERT INTO category_brands (category_id, brand_id)
SELECT c.id, b.id
FROM (VALUES
  ('video-games', 'sony'), ('video-games', 'microsoft'), ('video-games', 'nintendo'), ('video-games', 'valve'),
  ('video-games', 'asus'), ('video-games', 'lenovo'), ('video-games', 'logitech'), ('video-games', 'razer')
) AS cb(category, brand)
JOIN categories c ON c.slug = cb.category
JOIN brands b ON b.slug = cb.brand
ON CONFLICT DO NOTHING;

INSERT INTO category_starter_questions (category_id, question, position)
SELECT c.id, q.question, q.position
FROM (VALUES
  ('video-games', 'PS5 Pro vs Xbox Series X: which one should I buy?', 1),
  ('video-games', 'Is the Steam Deck OLED still worth it?', 2),
  ('video-games', 'Nintendo Switch 2 or a handheld PC?', 3),
  ('video-games', 'Best controller for PC gaming', 4)
) AS q(category, question, position)
JOIN categories c ON c.slug = q.category
ON CONFLICT (category_id, question) DO NOTHING;
