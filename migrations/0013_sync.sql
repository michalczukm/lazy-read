-- Manual queue order must survive tied or out-of-order capture times.
WITH arranged AS (
  SELECT id, row_number() OVER (ORDER BY position, rowid) AS slot FROM articles
), saved AS (
  SELECT createdAt, row_number() OVER (ORDER BY createdAt, rowid) AS slot FROM articles
), placement AS (
  SELECT id, slot + max(createdAt - slot) OVER (ORDER BY slot) AS stamp
  FROM arranged JOIN saved USING (slot)
)
UPDATE articles SET position = stamp FROM placement WHERE articles.id = placement.id;

CREATE TABLE syncReceipts (
  opId TEXT PRIMARY KEY NOT NULL,
  id TEXT NOT NULL
);

CREATE TABLE retiredArticles (
  id TEXT PRIMARY KEY NOT NULL
);

CREATE TABLE priorities (
  version INTEGER NOT NULL,
  ids TEXT NOT NULL
);
INSERT INTO priorities VALUES (0, '[]');
