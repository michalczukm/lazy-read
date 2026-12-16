# Authorize ChatGPT separately from iPhone Share

The Shortcut can only save a link. ChatGPT also needs queue metadata, so the owner approves a separate OAuth connection with an explicit consent screen and PKCE. The Worker checks the active connection in D1 on each request because revocations in Workers KV can take time to propagate.
