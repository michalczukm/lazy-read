# Deploy the private reader

Run the following from the project root using the pinned Cloudflare CLI. Keep credentials in private files or secret stores. Never paste them into chat, commits or command arguments.

## Local check

```sh
pnpm install --frozen-lockfile
pnpm verify
pnpm exec cf deploy --prebuilt --dry-run
```

The dry run checks the production build and reports its bindings. It cannot confirm account permissions or deployed network access. For a manual offline check, follow the [local preview instructions](../README.md#run-locally). Rebuild with `pnpm build` after using `pnpm preview`, which uses local development bindings.

## Before merging the account upgrade

A push to `main` deploys automatically. Prepare the following first. For a fresh install skip the backup steps.

1. Pause Shortcut and MCP saves. Sync every device on the old version. On a device with complete downloads, export the [private ZIP](reader.md#back-up-and-restore). Restore it in a separate empty Local installation. In airplane mode check counts, notes, Up next, progress and an illustrated article missing from its publisher. Keep the unencrypted ZIP safe. Stop if anything important is missing.
2. Record the current Worker version and its D1, R2 and KV bindings. Keep the old `lazy-read` database, `lazy-read-media` bucket and OAuth namespace private and intact. Never attach the old Worker to the new data.
3. Configure AuthKit and Cloudflare below. Keep the existing app origin. Changing it strands browser storage on the previous origin.
4. After deployment, follow [Existing Cloud libraries](#existing-cloud-libraries) and the release checks before inviting readers.

## Configure WorkOS AuthKit

Use a dedicated [WorkOS environment](https://workos.com/docs/authkit/environments). Use staging for local development and production for real users. Production requires billing details. Use the included WorkOS-hosted domain and email delivery. A branded AuthKit domain is a [paid add-on](https://workos.com/pricing).

1. Use the default application with the default [ClientId issuer and session claims](https://workos.com/docs/authkit/sessions). Enable email and password, email verification, password recovery and [Google OAuth](https://workos.com/docs/integrations/google-oauth). In production register the exact redirect URI shown by WorkOS in Google Cloud and put the Google credentials in WorkOS.
2. Register the following exact URLs, replacing `https://reader.example.org` with the app origin. Do the same for the local server with its actual loopback port in staging.

   | WorkOS setting | Example |
   | --- | --- |
   | Default redirect URI | `https://reader.example.org/api/callback` |
   | Initiate login URL | `https://reader.example.org/api/login` |
   | Sign-out URI | `https://reader.example.org/` |

3. Under **Applications → Sessions**, set maximum session length to **90 days**. Keep access tokens short. Check the actual inactivity timeout and test an idle sign-in. [WorkOS measures inactivity between refreshes](https://workos.com/blog/session-length-access-token-duration-inactivity-timeout). The Worker also caps the session at 90 days from active authentication. The MCP renewal period is separate.
4. For the pilot disable [public signup](https://workos.com/docs/authkit/invite-only-signup). Invite the first reader under **Users → Invites**. Leave the default hosted acceptance flow. Anyone with an [individual invitation](https://workos.com/docs/authkit/invitations) can accept with another address. Keep links private. Enable public signup later in the same dashboard.
5. Copy the application client ID and a server API key for the same environment. The Worker needs [authentication](https://workos.com/docs/reference/authkit/authentication) and [session revocation](https://workos.com/docs/reference/authkit/session) access (`authn:write`). Keep keys, tokens and callback query strings out of browser bundles, logs and traces.

## Cloudflare resources

Use the Workers dashboard in one Cloudflare account. For a new install create a Worker named `lazy-read` with Git integration off. Set up a stable HTTPS origin. Use the existing Worker when upgrading.

1. Create a fresh D1 database named `lazy-read-cloud` and private R2 bucket named `lazy-read-cloud-media`. Verify they are empty. [Worker configuration](../cloudflare.config.ts) binds them as `DB` and `MEDIA` and requests a new KV binding named `READER_OAUTH` for MCP. Keep the old namespace separate.
2. In **Worker → Settings → Variables and Secrets**, add the following as secrets. Save and deploy the settings. Keep the old password until the old version has stopped serving traffic.

   | Name | Value |
   | --- | --- |
   | `APP_ORIGIN` | Exact public origin, e.g. `https://reader.example.org`, without a trailing slash |
   | `WORKOS_CLIENT_ID` | Application client ID |
   | `WORKOS_API_KEY` | Private WorkOS API key |

3. Preserve the Worker’s `global_fetch_strictly_public` flag. Keep request and response bodies and outbound article URLs out of logs. `/api/assist` remains a credential-free, rate-limited fetch for Local readers.
4. Check the GitHub secrets below. CI migrates the configured D1 before deployment. For CLI-only deployments run `pnpm exec cf d1 list --name lazy-read-cloud`, verify the database UUID, run `pnpm exec cf d1 migrations apply <UUID>`, then `pnpm exec cf deploy --prebuilt` after the local check.

## Production deployments with GitHub Actions

Add two [Actions repository secrets](https://github.com/michalczukm/lazy-read/settings/secrets/actions).

| Secret | Value |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | The account that owns the `lazy-read` Worker and its storage |
| `CLOUDFLARE_API_TOKEN` | A [Cloudflare API token](https://developers.cloudflare.com/cf/ci/) with the [Editor role](https://developers.cloudflare.com/workers/authorization/workers/#bindings) for the existing `lazy-read` Worker and D1 edit access in that account |

Push to `main` or select **Run workflow** on the [CI page](https://github.com/michalczukm/lazy-read/actions/workflows/ci.yml) and choose `main`. If Cloudflare reports a conflict with the dashboard starter, confirm that `lazy-read` is still the disposable Hello World Worker. Run the workflow manually with **Replace the dashboard starter** checked. This passes `--force`, which can overwrite remote settings and replace an active traffic split. Leave it unchecked for an existing reader.

[CI](../.github/workflows/ci.yml) runs `pnpm verify` and a Cloudflare dry run. Pull requests stop there. Only the deployment step on `main` receives the secrets. It skips superseded commits, looks up the D1 database named in the build, applies pending migrations, checks that none remain and publishes the same build. Verify the three Worker secrets and the new storage bindings after deployment.

Inspect migrations before merging. If a release fails, fix the cause and rerun the latest `main` workflow. A failed deploy can leave migrations applied.

## Existing Cloud libraries

Every account starts empty. Migrations [0017](../migrations/0017_readers.sql) and [0018](../migrations/0018_sessions.sql) isolate any earlier tables under legacy names. Nothing grants ownership of previous data to the first person who signs in.

Close all old tabs and Home Screen installations, reopen online and verify the new sign-in screen. Old Cloud copies stay on their devices with sync paused. Choose **Keep local copy** to back them up. Restore the verified ZIP in one empty Local installation, then choose **Enable cloud sync → Sign in to preview**. Verify the destination account before confirming. Avoid importing from multiple old installations.

The [transfer](../web/transfer.ts) sends links, metadata and full notes. Web downloads stay on the importing device. Keep your ZIP for articles that another device can no longer download. Remove `OWNER_PASSWORD` from the Worker after cutover, replace the Shortcut key and reconnect each MCP client. Retain the former storage until the owner explicitly approves removal.

## Suspend or restore a reader

Find the verified user ID in WorkOS. In the **lazy-read-cloud** D1 console, substitute that ID and verify the email and reader ID before updating.

```sql
SELECT readerId, email, suspended FROM readers WHERE workosId = 'user_REPLACE_ME';
UPDATE readers SET suspended = 1 WHERE workosId = 'user_REPLACE_ME' RETURNING readerId, email, suspended;
```

Check that exactly one row changed. The next private request from this reader, including Shortcut, MCP and refresh requests, is denied. Existing offline copies remain readable. Changing `suspended` back to `0` restores access, including unexpired credentials. Revoke compromised credentials separately. Suspending someone in Lazy Read retains their library.

## Release checks

Use test data on a trusted HTTPS origin. On a physical iPhone, install from Safari using Add to Home Screen. Run the [reader steps](reader.md) from the Home Screen icon. Use a separate installation for restore tests.

### Local

- Start without signing in. Paste a public HTTPS link into **Article URL** and tap **Save**. Verify a blocked page can use `/api/assist` once without credentials and that turning off **Assisted import** prevents the request. Confirm no private API traffic.
- Cold-launch in airplane mode. Open an illustrated Archive article, reorder Inbox, search and save a link. Reconnect and verify the link downloads. Check VoiceOver, the centered **Reader** and **Original** switch, and image recovery using **… → Download images**.
- Export a ZIP to Files, restore it into an empty Local library and check images, Up next and the saved paragraph offline. Confirm that cancelling a replacement preserves the existing library.

### Cloud

- Check Google, password login and recovery in a real WorkOS environment. Check both signup paths without an invite. Verify the same verified email opens one library. Verify return from hosted sign-in to the installed reader on an iPhone.
- Use two readers. Save the same URL with different progress, then authorize the same MCP client. Suspend one reader and verify the other can still read, save and revoke. Try to resume the suspended reader’s unsent edits with the other account. They must stay on the device.
- Verify an unauthenticated request to `/api/library` returns 401. Confirm `/mcp` challenges an unauthenticated client and identifies the protected resource on this origin.
- From Local, preview a transfer, cancel and confirm no uploads. Repeat with a conflict, choose a copy and approve the merge. Verify Inbox, Archive and Up next on another signed-in device.
- Configure [the Shortcut](shortcut.md), then save a public URL from Safari and a second app. Confirm only one entry for a repeated URL.
- Wait for **Available offline** in the installed app. Cold-launch in airplane mode, open a previously unread illustrated article, change the text size and read a few paragraphs. Check that unsynced changes block sign-out. Reconnect and verify the saved position on the other device.
- Connect two [MCP clients](mcp.md), make a selection and save, and revoke one client. Confirm the other client and the Shortcut still work.
- Stop syncing on one device. Verify that downloads survive and new Local edits stay there. On the other device, sign out and confirm that the Cloud copy disappears from that installation.

## Updates and recovery

For a regression, stop new writes and preserve both sets of storage. Prefer rolling forward. Only roll back to a Worker compatible with its bound schema. If returning to the single-owner deployment, isolate the multi-reader version and restore the old Worker with **only** its previous private bindings and secrets. Restrict access during recovery because old credentials may become valid again. A Worker rollback leaves D1, R2 and KV contents unchanged. An older client cannot open the [upgraded device database](../web/offline.ts). Use a separate installation and the verified backup for legacy recovery. Keep new accounts and edits in the new storage for recovery.
