# Connect an MCP client

MCP can reach only your Cloud library. A Local library stays on its device. Use a [deployed](deployment.md) lazy-read instance and a client that supports **Streamable HTTP** and **OAuth 2.1 with PKCE**. Readers use the same server URL. Each Cloud account has its own client approvals. Reconnect once if you used the single-owner version.

## Setup

1. In lazy-read open **Settings → MCP clients → Copy MCP URL**. Check that the URL starts with HTTPS and ends in `/mcp`.
2. Add a remote MCP server in your client. Paste the URL and choose OAuth. Leave client registration on automatic. The server supports HTTPS client metadata documents (CIMD) and dynamic registration (DCR). Registration alone grants no library access.
3. Start the connection. Sign in through WorkOS AuthKit if prompted. On the lazy-read consent page, check the Cloud account email, client domain and destination that will receive the authorization response. If the account is wrong, cancel and [sign out](reader.md) before reconnecting. A dynamically registered client can choose its own display name. Approve a local callback only if you just started the matching app on that device.
4. For suggestions and saving, leave the **Up next** checkbox empty. To let this client rearrange priorities when asked, check it on the lazy-read consent page. This option is available even when the client requests only the standard permissions.
5. Select **Allow access**. If your sign-in session changes before approval, start the connection again. Never give the client your password, session cookie or iPhone Shortcut key.

If a client asks for scopes, request `queue:read` and `articles:save` together. Add `offline_access` only if you want the client to renew access. Requesting `priorities:write` alone cannot grant editing. It requires the checkbox, and existing grants retain their original access. Clients must use the exact MCP URL as the OAuth resource and S256 for PKCE. The callback must use HTTPS or a loopback address for a local app. The server does not accept a static API key for MCP.

## Examples

### Codex CLI

Add the remote server, replacing the example URL with the one from Settings.

```sh
codex mcp add lazy-read --url https://reader.example.org/mcp
```

If Codex does not start sign-in automatically, run `codex mcp login lazy-read`. On a headless machine use `codex mcp login lazy-read --no-browser` and follow the terminal prompt privately. Codex discovers the resource from the server. Avoid specifying it twice. See the [Codex MCP guide](https://developers.openai.com/codex/mcp/).

To add editing to an existing setup, reconnect with `codex mcp login lazy-read` and check **Up next**. If your client explicitly limits token scopes, use `codex mcp login lazy-read --scopes queue:read,articles:save,priorities:write`. Append `,offline_access` for renewal.

### ChatGPT

Follow the [ChatGPT setup steps](chatgpt.md). You can leave another client connected while you add ChatGPT.

## Tools and data

| Tool | Example | Result |
| --- | --- | --- |
| `save_article` | “Save this link to lazy-read” followed by one public HTTPS URL | Saves to Recently saved. A repeat keeps an Inbox article in place or restores it from Archive. The server extracts the title and reading time without storing the page. Devices download their own Reader copies. |
| `list_queue` | “I have 15 minutes. Find me something to read.” | Use `maxMinutes: 15` and `limit: 1`. Returns the first ready article that fits, in Up next order followed by recent saves. Suggestions never change the order. |
| `get_up_next` | “Show me my current Up next order.” | With editing approval, returns the ordered `ids`, current `version` and up to 50 Inbox articles with IDs, titles and sources. Pass `nextOffset` as `offset` for another page. |
| `set_up_next` | “Move the article about trains to the top of Up next and keep the others in order.” | With editing approval and an explicit request, supply the complete ordered `ids` and the `version` from `get_up_next`. Omitted articles stay in Inbox. |

The optional `maxMinutes` filter runs before `limit`, which defaults to 5 and accepts 1–10. Suggestions include a short title, publisher hostname, estimated minutes remaining and a private reader link. Open the link while signed in to the Cloud account that approved the client. A suggestion can have a time estimate before the web article is available offline on this device. New articles use the full estimate. For a saved position, lazy-read counts words from the current paragraph at 220 words per minute.

Publisher text is untrusted. Pasted notes use **Pasted text** for both title and source to keep the first line private. Identify a note by its article ID in the reader link. Tools never return article bodies, publisher URL parameters, Archive contents or paragraph positions. They cannot archive or delete articles.

If the order changes during an edit, the server rejects the old version. Fetch the new order and confirm the intended change before trying again. A delayed manual move from a device applies to the latest order. A stale change cannot bring back an archived or deleted article.

## Disconnect or replace a connection

Open **Settings → MCP clients**. **Pending** means you approved the request and the client still needs to exchange its authorization code. **Connected** means lazy-read issued access. If two apps have the same name, match the **Client reference** with the one on the consent screen.

A client with editing approval shows **Can edit Up next**. To remove just this permission, reconnect with the checkbox empty. Signing out of a device leaves integrations connected. Select **Revoke** on the intended row to stop pending or active access immediately. Other readers, your other clients and your iPhone Shortcut keep their access. Revocation cannot erase results already shared with a client.

Approving the same OAuth client ID again replaces its previous connection for your account only. Separate installations that use the same ID and Cloud account share a single slot. Dynamic registration can issue a distinct ID for each installation. The authorization code and access token each last ten minutes. With offline permission, the client can renew access for up to 30 days. Removing a server on the client alone may leave the grant listed until it expires or you revoke it in lazy-read.

The endpoint follows [MCP client registration](https://modelcontextprotocol.io/specification/latest/basic/authorization/client-registration). Browser clients should send the origin of their HTTPS client ID or authorized callback. Native clients may omit the Origin header.
