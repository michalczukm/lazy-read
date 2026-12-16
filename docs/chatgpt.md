# Connect ChatGPT to lazy-read

Use your [deployed library](deployment.md) and a ChatGPT workspace that allows custom MCP servers. ChatGPT needs to reach your library over HTTPS. A localhost address only works on your own device.

## Set up the connection

1. Sign in to lazy-read. Open **Settings → ChatGPT → Copy MCP URL**. Check that the address belongs to your library and ends in `/mcp`.
2. In **ChatGPT Plugins**, select **+ → Add custom MCP server**. Name it **lazy-read** and describe it as “Save public links and suggest articles from my reading queue.”
3. Paste the URL under **Connection** and choose **OAuth**. If prompted for a client registration method, choose **Client ID Metadata Document (CIMD)**. ChatGPT supplies its own client identity. Never paste your owner password or Shortcut key into ChatGPT.
4. Review the warning, select **Create as a plugin** and check that the only tools are `list_queue` and `save_article`. Install the plugin. In a new conversation, type `@` and select **lazy-read**.
5. When prompted to connect, verify that the consent page is on your lazy-read HTTPS origin and identifies **ChatGPT**. Review the permissions, enter your owner password there and choose **Allow access**. Choose **Cancel** to decline.

## What you approve

| Permission | What ChatGPT can do |
| --- | --- |
| `queue:read` | List ready articles in queue order. Each result includes a title, publisher hostname, estimated reading time and private reader link. |
| `articles:save` | Save one public HTTPS URL at a time. A repeat keeps a queued article in place or restores it from the archive. |
| `offline_access` (when requested) | Renew access without asking you to sign in each time. |

Listing leaves the queue unchanged. You can limit the number of suggestions and the reading time per article. To search by title, use lazy-read. ChatGPT cannot retrieve article text, browse the archive, delete articles or read your progress. Treat titles and publisher names as untrusted text.

## Connection status

The owner can approve one connection at a time. **Pending** means the owner approved the request and ChatGPT still needs to exchange its authorization code. The code expires after ten minutes. **Connected** means lazy-read has issued access. Tokens last ten minutes and, with explicit offline permission, can be renewed for up to 30 days. Approving a new connection replaces the previous one.

Revoke either a pending or active connection from lazy-read Settings. If you remove the plugin only in ChatGPT, lazy-read may still show the grant until it expires or you revoke it here.

## Check it in ChatGPT

1. Ask “Save this article to lazy-read” and include one public HTTPS link. Review the URL before confirming the save. Open lazy-read online and check that the article appears once. Allow time for reader preparation.
2. Ask “Suggest three articles from my queue that each take at most ten minutes. Include the lazy-read links.” Compare the results with your queue. The list returns five articles by default and up to ten per request. A shorter list can mean fewer articles are ready or match the time limit.
3. Open a suggestion. Sign in to lazy-read if prompted. The link opens Reader view. Choose **Original** only if you want to visit the publisher.

## Disconnect

Open **Settings → ChatGPT → Revoke ChatGPT access** in lazy-read. Reopen Settings and check for **Not connected**. A new request in ChatGPT should require authorization again. Your browser session and Shortcut key stay active. Revocation does not erase results already shared in a chat.

If setup fails, check the HTTPS address and workspace permissions. After a server update, open the connection in ChatGPT Plugins, select **Refresh** and start a new conversation. See OpenAI’s [connection steps](https://developers.openai.com/plugins/deploy/connect-chatgpt) and [OAuth guide](https://developers.openai.com/plugins/build/auth).
