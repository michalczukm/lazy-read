# Connect ChatGPT to lazy-read

Use a [deployed library](deployment.md) and a ChatGPT workspace that allows custom MCP servers. The [MCP guide](mcp.md) describes the two tools, permissions and other supported clients.

1. In lazy-read open **Settings → MCP clients → Copy MCP URL**.
2. In **ChatGPT Plugins**, select **+ → Add custom MCP server**. Name it **lazy-read** and describe it as “Save public links and suggest articles from my reading queue.”
3. Paste your HTTPS URL under **Connection** and choose **OAuth**. If prompted for a registration method, choose **Client ID Metadata Document (CIMD)**.
4. Review the warning, select **Create as a plugin** and check that the only tools are `list_queue` and `save_article`. Install the plugin. In a new conversation, type `@` and select **lazy-read**.
5. On the lazy-read consent page, verify the client domain and redirect destination belong to ChatGPT. Enter the owner password there and choose **Allow access**. Never paste the password or Shortcut key into ChatGPT.
6. Ask ChatGPT to save a public URL and suggest three articles from your queue with reading times under ten minutes. Open a suggestion and check that it opens Reader after sign-in.

To disconnect, choose **Revoke** on the ChatGPT row in **Settings → MCP clients**. Other clients stay connected. After a server update, open the connection in ChatGPT Plugins, select **Refresh** and start a new conversation.

See OpenAI’s [connection steps](https://developers.openai.com/plugins/deploy/connect-chatgpt) and [OAuth guide](https://developers.openai.com/plugins/build/auth).
