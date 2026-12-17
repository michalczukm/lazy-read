CREATE TABLE mcpConnections (
  clientId TEXT PRIMARY KEY NOT NULL,
  connection TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  clientDomain TEXT,
  redirectOrigin TEXT NOT NULL,
  grantId TEXT,
  expiresAt INTEGER NOT NULL
);

INSERT INTO mcpConnections (clientId, connection, name, clientDomain, redirectOrigin, grantId, expiresAt)
SELECT 'https://chatgpt.com/oauth/client.json', connection, 'ChatGPT', 'chatgpt.com', 'https://chatgpt.com', grantId, expiresAt
FROM chatgpt;

DROP TABLE chatgpt;
