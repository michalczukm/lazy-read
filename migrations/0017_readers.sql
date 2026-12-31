-- Keep the single-owner tables for recovery without assigning them to a new account.
ALTER TABLE articles RENAME TO legacyArticles;
ALTER TABLE imageCleanup RENAME TO legacyImageCleanup;
ALTER TABLE syncReceipts RENAME TO legacySyncReceipts;
ALTER TABLE retiredArticles RENAME TO legacyRetiredArticles;
ALTER TABLE priorities RENAME TO legacyPriorities;
ALTER TABLE readingTheme RENAME TO legacyReadingTheme;
ALTER TABLE shortcut RENAME TO legacyShortcut;
ALTER TABLE mcpConnections RENAME TO legacyMcpConnections;

CREATE TABLE articles (
  readerId TEXT NOT NULL,
  id TEXT NOT NULL,
  url TEXT NOT NULL,
  normalizedUrl TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  archived INTEGER NOT NULL DEFAULT 0,
  createdAt INTEGER NOT NULL,
  position INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'failed',
  startedAt INTEGER,
  minutes INTEGER,
  reader TEXT,
  paragraph INTEGER NOT NULL DEFAULT 0,
  progressVersion INTEGER NOT NULL DEFAULT 0,
  rewindBase INTEGER NOT NULL DEFAULT 0,
  rewindFrom INTEGER NOT NULL DEFAULT 0,
  remainingMinutes INTEGER,
  PRIMARY KEY (readerId, id),
  UNIQUE (readerId, normalizedUrl)
);

CREATE TABLE imageCleanup (
  readerId TEXT NOT NULL,
  revision INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL,
  startedAt INTEGER NOT NULL,
  deleteAfter INTEGER NOT NULL DEFAULT 0,
  UNIQUE (readerId, id, startedAt)
);

CREATE TABLE syncReceipts (
  readerId TEXT NOT NULL,
  opId TEXT NOT NULL,
  id TEXT NOT NULL,
  PRIMARY KEY (readerId, opId)
);

CREATE TABLE retiredArticles (
  readerId TEXT NOT NULL,
  id TEXT NOT NULL,
  PRIMARY KEY (readerId, id)
);

CREATE TABLE priorities (
  readerId TEXT PRIMARY KEY NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  ids TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE readingTheme (
  readerId TEXT PRIMARY KEY NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  active TEXT,
  preferredDark TEXT,
  opId TEXT
);

CREATE TABLE shortcut (
  readerId TEXT PRIMARY KEY NOT NULL,
  keyHash BLOB UNIQUE NOT NULL
);

CREATE TABLE mcpConnections (
  readerId TEXT NOT NULL,
  clientId TEXT NOT NULL,
  connection TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  clientDomain TEXT,
  redirectOrigin TEXT NOT NULL,
  grantId TEXT,
  expiresAt INTEGER NOT NULL,
  canEditPriorities INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (readerId, clientId)
);
