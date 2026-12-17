# Authorize each MCP client independently

One client-specific grant could not serve a phone assistant and a desktop reader at the same time. Use OAuth client metadata documents and dynamic registration, with owner consent for each client ID. D1 binds each approval to its own connection so replacing or revoking one cannot disable a different client or the Shortcut.
