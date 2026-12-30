# lazy-read

An iPhone-first reader for public web articles. Start with **Local** to keep a library on this device without signing in. Choose **Cloud** and sign in with Google or email and password through WorkOS AuthKit. Each reader has one private library that syncs links, priorities and reading progress. Each device downloads web articles and illustrations for offline reading. Cloud also supports the [iPhone Shortcut](docs/shortcut.md) and [MCP clients](docs/mcp.md) such as Codex CLI or [ChatGPT](docs/chatgpt.md).

[Reader guide](docs/reader.md) · [Local storage and import research](docs/research/local-first.md)

| Choose a library | Pick what to read next | Read in dark mode |
| :---: | :---: | :---: |
| ![Setup offers Local and Cloud libraries with an option for assisted import](docs/screenshots/library.png) | ![Offline Inbox with Winter in Up next and two recently saved articles](docs/screenshots/inbox.png) | ![Winter open in the dark reader with text controls and an Archive article button](docs/screenshots/reader.png) |

## Run locally

Use Node.js 24.22 or later in the 24.x line and pnpm 11.8.0. The project includes the Cloudflare CLI, Vite, React and a pinned [lazy-theme](https://github.com/michalczukm/lazy-theme) with local fonts. Local development needs no Cloudflare login.

1. Run `pnpm install --frozen-lockfile`.
2. Local needs no credentials. For Cloud, configure [WorkOS staging](docs/deployment.md#configure-workos-authkit) and put `APP_ORIGIN`, `WORKOS_CLIENT_ID` and `WORKOS_API_KEY` in the ignored `.dev.vars` file, one `NAME="value"` per line.
3. Run `pnpm db:migrate` now and after adding migrations. It targets the local D1 database under `.cloudflare/state`.
4. Run `pnpm dev`, open the printed localhost URL and choose Local or Cloud.

To try offline reading, stop `pnpm dev` and run `pnpm preview` after migrating. This builds the app with its service worker and serves it on loopback using the same local database. For Cloud, match `APP_ORIGIN` and the registered redirects to the preview origin, including its port. Choose a mode at the preview URL, wait for the offline checkmark beside an article, disconnect and reload. Use the preview to verify a cold start.

Keep device clocks synchronized. Cloud sync pauses at most 90 days after sign-in or earlier on expiry. Sign in with the same account to resume. Secure cookies and offline features need a secure context. Use localhost for desktop development and a trusted HTTPS origin for an iPhone. An HTTP LAN address will not work.

## Cloudflare configuration

[cloudflare.config.ts](cloudflare.config.ts) routes `/api/*`, `/mcp`, `/oauth/*` and `/.well-known/*` to the Worker. It uses D1 (`DB`) for the library, a private R2 bucket (`MEDIA`) for private note illustrations, Workers KV (`READER_OAUTH`) for OAuth and a rate limiter (`LIMITER`). The development database ID is a local placeholder.

Follow the [deployment guide](docs/deployment.md) before merging the account upgrade. It uses fresh storage and requires a verified backup and new Worker secrets. Keep passwords and Shortcut keys out of source control, browser assets, logs and shared Shortcuts. Local commands below do not provision resources or deploy.

## Verify

Browser journeys require the `agent-browser` CLI on your PATH and Chromium installed with `agent-browser install`. Tests use isolated local storage and a simulated AuthKit service. They never need a WorkOS account.

| Command | Scope |
| --- | --- |
| `pnpm typecheck` | Generate Worker types and check the server and web app |
| `pnpm test` | Exercise Worker HTTP behavior in Miniflare |
| `pnpm build` | Build the Worker and static assets locally |
| `pnpm test:browser` | Build once and run each browser journey in sequence |
| `pnpm verify` | Run type checks, Worker tests and browser journeys |

Check Home Screen installation, sharing from Safari and another app, VoiceOver, airplane-mode cold launch and reconnect on a physical iPhone. Automated tests cannot establish iOS storage retention or compatibility with every publisher.

## Project notes

- [Architecture decisions](docs/adr/) and [glossary](GLOSSARY.md)
- [iPhone sharing and distribution](docs/research/ios.md)
- [Reading experience](docs/research/reading.md)
- [Article extraction](docs/research/extraction.md)

Keep local plans in `.scratch/<feature>/spec.md` and approved tickets in `.scratch/<feature>/issues/`. Git ignores `.scratch/`.
