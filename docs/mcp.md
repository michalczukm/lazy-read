# Connect an MCP client

Use a [deployed](deployment.md) lazy-read instance and a client that supports **Streamable HTTP** and **OAuth 2.1 with PKCE**. Each client uses the same server URL. You can connect several clients and revoke them independently.

## Setup

1. In lazy-read open **Settings → MCP clients → Copy MCP URL**. Check that the URL starts with HTTPS and ends in `/mcp`.
2. Add a remote MCP server in your client. Paste the URL and choose OAuth. Leave client registration on automatic. The server supports HTTPS client metadata documents (CIMD) and dynamic registration (DCR). Registration alone grants no library access.
3. Start the connection. In the browser, check that the address belongs to your lazy-read instance. Check the client domain and the destination that will receive the authorization response. A dynamically registered client can choose its own display name. Approve a local callback only if you just started the matching app on that device.
4. Enter the owner password **only on lazy-read** and select **Allow access**. Never give the client your password, session cookie or iPhone Shortcut key.

If a client asks for scopes, request `queue:read` and `articles:save` together. Add `offline_access` only if you want the client to renew access. Clients must use the exact MCP URL as the OAuth resource and S256 for PKCE. The callback must use HTTPS or a loopback address for a local app. The server does not accept a static API key for MCP.

## Examples

### Codex CLI

Add the remote server, replacing the example URL with the one from Settings.

```sh
codex mcp add lazy-read --url https://reader.example.org/mcp
```

If Codex does not start sign-in automatically, run `codex mcp login lazy-read`. On a headless machine use `codex mcp login lazy-read --no-browser` and follow the terminal prompt privately. Codex discovers the resource from the server. Avoid specifying it twice. See the [Codex MCP guide](https://developers.openai.com/codex/mcp/).

### ChatGPT

Follow the [ChatGPT setup steps](chatgpt.md). You can leave another client connected while you add ChatGPT.

## Tools and data

| Tool | Example | Result |
| --- | --- | --- |
| `save_article` | “Save this link to lazy-read” followed by one public HTTPS URL | Saves the URL immediately. A repeat keeps a queued article in place or restores it from the archive. Reader preparation happens separately. |
| `list_queue` | “Suggest three articles under ten minutes and include the lazy-read links” | Returns ready items in queue order. `limit` defaults to 5 and accepts 1–10. `maxMinutes` is an optional inclusive limit per article. |

Suggestions include a short title, publisher hostname, estimated reading time and a private link to the reader. A reader link still requires sign-in. Titles and site names come from publishers and may be untrustworthy. The tools do not return full articles, publisher URL parameters, the archive or reading progress. They cannot delete or reorder articles.

## Disconnect or replace a connection

Open **Settings → MCP clients**. **Pending** means the owner approved the request and the client still needs to exchange its authorization code. **Connected** means lazy-read issued access. If two apps have the same name, match the **Client reference** with the one on the consent screen.

Select **Revoke** on the intended row to stop pending or active access immediately. Other clients and the iPhone Shortcut stay active. Revocation cannot erase results already shared with a client.

Approving the same OAuth client ID again replaces its previous connection. Separate installations that use the same ID therefore share a single slot. Dynamic registration can issue a distinct ID for each installation. The authorization code and access token each last ten minutes. With offline permission, the client can renew access for up to 30 days. Removing a server on the client alone may leave the grant listed until it expires or you revoke it in lazy-read.

The endpoint follows [MCP client registration](https://modelcontextprotocol.io/specification/latest/basic/authorization/client-registration). Browser clients should send the origin of their HTTPS client ID or authorized callback. Native clients may omit the Origin header.
