# Deploy the private reader

Run the following from the project root using the pinned Cloudflare CLI. Keep the owner password and the Shortcut key separate. Never paste either into chat, a Git commit or a command argument.

## Local check

```sh
pnpm install --frozen-lockfile
pnpm verify
pnpm exec cf deploy --prebuilt --dry-run
```

The dry run checks the production build and reports its bindings. It cannot confirm account permissions or deployed network access. For a manual offline check, follow the [local preview instructions](../README.md#run-locally). Rebuild with `pnpm build` after using `pnpm preview`, which uses local development bindings.

## Before publishing

Review logging and tracing for `POST /api/assist`. This public, rate-limited endpoint receives the article URL and fetches the page and images without creating a Cloud record. Keep request and response bodies and outbound subrequest URLs out of logs, traces and analytics. Preserve the Worker's `global_fetch_strictly_public` flag.

Apply pending D1 migrations in order before publishing the Worker. [0013](../migrations/0013_sync.sql) preserves existing order, initializes an empty Up next list and adds sync receipts and deleted article IDs. [0015](../migrations/0015_mcp.sql) adds time remaining and the MCP permission to edit Up next. Existing connections keep that permission off.

## First deployment from the Cloudflare dashboard

Use one Cloudflare account for all resources. If you already deployed the reader, skip to [GitHub Actions](#production-deployments-with-github-actions).

1. In [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages), create and deploy a **Hello World** Worker named `lazy-read`. Use a fresh Worker with a `workers.dev` address. Leave Git integration off.
2. Create the resources below. Keep the bucket private and use a dedicated KV namespace for OAuth. In the Worker’s **Bindings** tab, choose **Add binding** for each row.

| Resource | Resource name | Binding name |
| --- | --- | --- |
| D1 database | `lazy-read` | `DB` |
| R2 bucket | `lazy-read-media` | `MEDIA` |
| Workers KV namespace | `lazy-read-oauth` | `OAUTH_KV` |

3. Open **Settings → Variables and Secrets → Add**. Choose **Secret**, name it `OWNER_PASSWORD` and enter a unique password from your password manager. Select **Deploy**.
4. [Configure GitHub Actions](#production-deployments-with-github-actions). The workflow creates the D1 tables and deploys the reader. The Worker configuration supplies the rate limiter.

## Alternative first deployment with the CLI

1. Authenticate with `pnpm exec cf auth login --no-browser` on a headless machine. Check the target account with `pnpm exec cf auth whoami`. Creating a Worker requires the [Workers Admin role](https://developers.cloudflare.com/workers/authorization/workers/) at the product level. Initial setup also needs write access to D1, R2 and Workers KV. Stop if the target account or an existing resource belongs to another project.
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

## Production deployments with GitHub Actions

Add two [Actions repository secrets](https://github.com/michalczukm/lazy-read/settings/secrets/actions).

| Secret | Value |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | The account that owns the `lazy-read` Worker and its storage |
| `CLOUDFLARE_API_TOKEN` | A [Cloudflare API token](https://developers.cloudflare.com/cf/ci/) with the [Editor role](https://developers.cloudflare.com/workers/authorization/workers/#bindings) for the existing `lazy-read` Worker and D1 edit access in that account |

Push to `main` or select **Run workflow** on the [CI page](https://github.com/michalczukm/lazy-read/actions/workflows/ci.yml) and choose `main`. If Cloudflare reports a conflict with the dashboard starter, confirm that `lazy-read` is still the disposable Hello World Worker. Run the workflow manually with **Replace the dashboard starter** checked. This passes `--force`, which can overwrite remote settings and replace an active traffic split. Leave it unchecked for an existing reader.

[CI](../.github/workflows/ci.yml) runs `pnpm verify` and a Cloudflare dry run. Pull requests stop there. Only the deployment step on `main` receives the secrets. It skips superseded commits, looks up the D1 database named in the build, applies pending migrations, checks that none remain and publishes the same build. Cloudflare retains the existing `OWNER_PASSWORD`.

Inspect migrations before merging. If a release fails, fix the cause and rerun the latest `main` workflow. A failed deploy can leave migrations applied.

## Existing Cloud libraries

The move to device downloads requires no database changes. Keep the existing private R2 bucket and D1 content. They provide recovery for articles whose publishers have since removed them. New web saves and transfers retain only links and library metadata in Cloud. Pasted notes continue to sync in full.

After updating, close and reopen older installations to pick up the new app. Use **Retry** on any links saved by an older app that still show **Reader unavailable**. Verify that a previously stored article and its images still open with the publisher unavailable. Before any future removal of hosted copies, export a complete ZIP, restore it into a separate Local library and check the text and illustrations offline. Retain the hosted copies until the owner has verified recovery and chosen to remove them.

## Release checks

Use test data on a trusted HTTPS origin. On a physical iPhone, install from Safari using Add to Home Screen. Run the [reader steps](reader.md) from the Home Screen icon. Use a separate installation for restore tests.

### Local

- Start without signing in. Paste a public HTTPS link into **Article URL** and tap **Save**. Verify a blocked page can use `/api/assist` once without credentials and that turning off **Assisted import** prevents the request. Confirm no private API traffic.
- Cold-launch in airplane mode. Open an illustrated Archive article, reorder Inbox, search and save a link. Reconnect and verify the link downloads. Check VoiceOver, the centered **Reader** and **Original** switch, and image recovery using **… → Download images**.
- Export a ZIP to Files, restore it into an empty Local library and check images, Up next and the saved paragraph offline. Confirm that cancelling a replacement preserves the existing library.

### Cloud

- Verify an unauthenticated request to `/api/library` returns 401. Confirm `/mcp` challenges an unauthenticated client and identifies the protected resource on this origin.
- From Local, preview a transfer, cancel and confirm no uploads. Repeat with a conflict, choose a copy and approve the merge. Verify Inbox, Archive and Up next on another signed-in device.
- Configure [the Shortcut](shortcut.md), then save a public URL from Safari and a second app. Confirm only one entry for a repeated URL.
- Wait for **Available offline** in the installed app. Cold-launch in airplane mode, open a previously unread illustrated article, change the text size and read a few paragraphs. Check that unsynced changes block sign-out. Reconnect and verify the saved position on the other device.
- Connect two [MCP clients](mcp.md), make a selection and save, and revoke one client. Confirm the other client and the Shortcut still work.
- Stop syncing on one device. Verify that downloads survive and new Local edits stay there. On the other device, sign out and confirm that the Cloud copy disappears from that installation.

## Updates and recovery

Keep the same database, bucket and OAuth namespace across releases. Migration 0012 moves any existing ChatGPT connection to the per-client table. Apply it in the same release as the updated Worker. Earlier builds expect the old table and cannot manage the migrated grants. Avoid restoring stale grant data when recovering a release. Inspect new migrations before applying them. Check the current Worker version before updating. For an application regression, restore the previous compatible Worker version. A Worker rollback leaves D1, R2 and KV unchanged. Preserve saved articles and verify schema compatibility before rolling back.
