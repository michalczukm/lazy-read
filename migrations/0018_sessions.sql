ALTER TABLE sessions RENAME TO legacySessions;

CREATE TABLE readers (
  readerId TEXT PRIMARY KEY NOT NULL,
  workosId TEXT UNIQUE NOT NULL,
  email TEXT NOT NULL,
  suspended INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE pendingLogins (
  state TEXT PRIMARY KEY NOT NULL,
  verifierHash BLOB NOT NULL,
  returnTo TEXT NOT NULL,
  expectedReader TEXT,
  exchanging INTEGER NOT NULL DEFAULT 0,
  expiresAt INTEGER NOT NULL
);

CREATE TABLE sessions (
  tokenHash BLOB PRIMARY KEY NOT NULL,
  readerId TEXT NOT NULL REFERENCES readers(readerId),
  sessionId TEXT NOT NULL,
  refreshToken TEXT,
  refreshUntil INTEGER NOT NULL DEFAULT 0,
  accessExpiresAt INTEGER NOT NULL,
  expiresAt INTEGER NOT NULL
);

CREATE INDEX pendingLoginExpiry ON pendingLogins(expiresAt);
CREATE INDEX sessionExpiry ON sessions(expiresAt);
