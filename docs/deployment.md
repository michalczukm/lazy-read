# Deploy the private reader

Run the following from the project root using the pinned Cloudflare CLI. Keep the owner password and the Shortcut key separate. Never paste either into chat, a Git commit or a command argument.

## Local check

```sh
pnpm install --frozen-lockfile
pnpm verify
pnpm exec cf deploy --prebuilt --dry-run
```

The dry run checks the production build and reports its bindings. It cannot confirm account permissions or deployed network access. Rebuild with `pnpm build` after using `pnpm preview`, which uses local development bindings.

## First deployment

1. Authenticate with `pnpm exec cf auth login --no-browser` on a headless machine. Check the target account with `pnpm exec cf auth whoami`. The deployment needs write access to Workers scripts, D1, R2 and Workers KV. Stop if the target account or an existing resource belongs to another project.
2. Keep the production password in a password manager. Create a private JSON file outside the checkout, for example `~/.config/lazy-read/production.json`, with mode 0600. Set the single property `OWNER_PASSWORD` to a unique, randomly generated value. Keep the parent directory private and avoid reusing any development credentials.
3. For an empty account namespace, create the dedicated database and private media bucket once. The hints below request Western Europe. They do not enforce a data jurisdiction.

```sh
pnpm exec cf d1 create --name lazy-read --primary-location-hint weur
pnpm exec cf r2 buckets create --name lazy-read-media --location-hint weur
```

4. Use the actual database UUID from the creation result or `pnpm exec cf d1 list`. Set `D1_ID` in the current shell. Check pending migrations and apply them before publishing the Worker. The local development UUID is unsuitable for a hosted database.

```sh
pnpm exec cf d1 migrations list "${D1_ID:?set the lazy-read database UUID}"
pnpm exec cf d1 migrations apply "${D1_ID:?set the lazy-read database UUID}"
pnpm exec cf deploy --prebuilt --secrets-file "$HOME/.config/lazy-read/production.json"
```

5. Cloudflare provisions the OAuth KV namespace for this Worker. Confirm that the Worker uses the intended D1, private R2 and dedicated OAuth bindings. Leave public bucket access off. Keep the same HTTPS origin for the PWA, Shortcut and MCP connections. The app shell, login and OAuth discovery endpoints are reachable by visitors. Only an authenticated owner can read the library or approve a connection.

## Release checks

- Verify an unauthenticated request to `/api/library` returns 401. Confirm `/mcp` challenges an unauthenticated client and identifies the protected resource on this origin.
- Install the site from Safari using Add to Home Screen. Sign in, configure [the Shortcut](shortcut.md), then save a public URL from Safari and a second app. Confirm only one entry for a repeated URL.
- Wait for **Available offline** in the installed app. Cold-launch in airplane mode, open a previously unread illustrated article, change the text size and read a few paragraphs. Reconnect and verify the saved position. Check the Original fallback, VoiceOver and sign-out.
- Connect two [MCP clients](mcp.md), make a selection and save, and revoke one client. Confirm the other client and the Shortcut still work.

## Updates and recovery

Keep the same database, bucket and OAuth namespace across releases. Migration 0012 moves any existing ChatGPT connection to the per-client table. Apply it in the same release as the updated Worker. Earlier builds expect the old table and cannot manage the migrated grants. Avoid restoring stale grant data when recovering a release. Inspect new migrations before applying them. Check the current Worker version before updating. For an application regression, restore the previous compatible Worker version. A Worker rollback leaves D1, R2 and KV unchanged. Preserve saved articles and verify schema compatibility before rolling back.
