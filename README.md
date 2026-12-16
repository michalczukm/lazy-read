# lazy-read

Use **Share → Save to lazy-read** on iPhone or paste a public article link into the app. The [iOS Shortcut](docs/adr/0001-iphone-sharing.md) uses a revocable save-only key configured once. The planned Home Screen web app will have an English interface. Reorder the queue, archive articles and search titles across both collections, even with typos.

Read the downloaded queue with illustrations offline and sync reading progress on reconnect. If two devices independently change the same reading position, the farther paragraph wins. Open the live original online and return to the same paragraph in reader view.

The first release focuses on web articles. Newsletters and subscription feeds are out of scope. The interface will use [lazy-theme](https://github.com/michalczukm/lazy-theme). Cloudflare will host the service, with article text and metadata in D1 and illustrations in private R2 storage. Later, a ChatGPT MCP connection should let the reader save a URL or choose what to read from the same library.

## Research

- [iPhone sharing and distribution](docs/research/ios.md) compares a native Share Extension with a Home Screen web app and an iOS Shortcut.
- [Reading experience](docs/research/reading.md) covers Safari Reader, typography and accessibility.
- [Article extraction](docs/research/extraction.md) compares two parsers on four public pages and examines Cloudflare storage options.
- [Glossary](GLOSSARY.md) defines the terms used across the project.

## Development

The [architecture decisions](docs/adr/) record agreed trade-offs. There is no runnable build yet.

The local planning directory is `.scratch/` and is ignored by Git. Keep each feature's specification in `.scratch/<feature>/spec.md` and each approved ticket in its own file under `.scratch/<feature>/issues/`.
