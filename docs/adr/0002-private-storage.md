# Keep the library on Cloudflare and the queue on each device

[ADR 0011](0011-device-library.md) supersedes the download policy below. The device now keeps both Inbox and Archive.

D1 holds article text, order and reading progress. Illustrations can exceed D1's row limit, so an authenticated Worker serves them from private R2. Each device downloads the queue and both collections' titles while the app is open because iOS can evict local data and does not guarantee background sync.
