CREATE TABLE chatgpt (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  connection TEXT NOT NULL,
  grantId TEXT,
  expiresAt INTEGER NOT NULL
);
