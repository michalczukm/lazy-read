# Connect ChatGPT to lazy-read

Use Cloud mode with a [deployed library](deployment.md) and a ChatGPT workspace that allows custom MCP servers. The [MCP guide](mcp.md) describes the tools, permissions and other supported clients.

1. In lazy-read open **Settings → MCP clients → Copy MCP URL**.
2. In **ChatGPT Plugins**, select **+ → Add custom MCP server**. Name it **lazy-read** and describe it as “Save public links and suggest articles from my Inbox.”
3. Paste your HTTPS URL under **Connection** and choose **OAuth**. If prompted for a registration method, choose **Client ID Metadata Document (CIMD)**.
4. Review the warning, select **Create as a plugin** and install the plugin. In a new conversation, type `@` and select **lazy-read**.
5. Sign in through WorkOS AuthKit if prompted. On the lazy-read consent page, check the Cloud account email and verify the client domain and redirect destination belong to ChatGPT. Leave the **Up next** checkbox empty for saving and suggestions. Check it only if you want ChatGPT to rearrange priorities on request. Choose **Allow access**. Never paste your password or Shortcut key into ChatGPT.
6. Ask ChatGPT to save a public URL. Then ask “I have 15 minutes. Find me something to read.” The first ready article that fits by time remaining comes from Up next, then from recent saves. Open the private link to read it.
7. Check the plugin tools. By default, ChatGPT gets `list_queue` and `save_article`. With editing approval, ChatGPT also gets `get_up_next` and `set_up_next`. Try “Move the article about trains to the top of Up next and keep the others in order.”

To change an existing connection, reconnect and make the choice on the lazy-read consent page. Look for **Can edit Up next** in lazy-read Settings. If the tools have not updated, select **Refresh** in ChatGPT Plugins and start a new conversation. ChatGPT has no access to a Local library.

Signing out of lazy-read leaves ChatGPT connected. To disconnect, choose **Revoke** on the ChatGPT row in **Settings → MCP clients**. This affects only your Cloud account and leaves other clients connected.

See OpenAI’s [connection steps](https://developers.openai.com/plugins/deploy/connect-chatgpt) and [OAuth guide](https://developers.openai.com/plugins/build/auth).
