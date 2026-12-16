CREATE TABLE shortcut (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  keyHash BLOB NOT NULL
);
