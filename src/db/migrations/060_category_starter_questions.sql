-- AI Engine API - Category starter questions
-- Migration: 060_category_starter_questions.sql
-- Description: Default starter questions per Category, shown on the Category page and
--              used to start a search (idempotent: the runner re-runs every file)

CREATE TABLE IF NOT EXISTS category_starter_questions (
  id SERIAL PRIMARY KEY,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  UNIQUE (category_id, question)
);

INSERT INTO category_starter_questions (category_id, question, position)
SELECT c.id, q.question, q.position
FROM (VALUES
  ('tvs', 'Best OLED under $1500', 1),
  ('tvs', 'Best TV for a bright living room', 2),
  ('tvs', 'Best TV for gaming on PS5 and Xbox', 3),
  ('tvs', 'Is a mini-LED TV worth it over OLED?', 4),
  ('tech', 'Best laptop for students under $1000', 1),
  ('tech', 'Best smartphone camera right now', 2),
  ('tech', 'MacBook Air vs Dell XPS for everyday work', 3),
  ('tech', 'Best budget phone under $400', 4)
) AS q(category, question, position)
JOIN categories c ON c.slug = q.category
ON CONFLICT (category_id, question) DO NOTHING;
