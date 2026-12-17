# Synchronize edits by article ID

A phone can reorder its reading list offline while an MCP client adds articles. IndexedDB stores each edit with its pending operation, and D1 records applied operation IDs so a retry cannot replay an old move. A manual move names its destination article, while a bulk priority edit checks the current revision.
