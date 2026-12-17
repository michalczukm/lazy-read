ALTER TABLE articles ADD COLUMN remainingMinutes INTEGER;
ALTER TABLE mcpConnections ADD COLUMN canEditPriorities INTEGER NOT NULL DEFAULT 0;
