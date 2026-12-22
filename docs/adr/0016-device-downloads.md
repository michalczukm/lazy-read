# Keep new web downloads on each device

This updates the web article storage and transfer decisions in [0002](0002-private-storage.md), [0010](0010-local-import.md) and [0015](0015-library-transfer.md).

A successful save means the device committed the URL and any pending sync operation together. Downloads run independently while the app is active. Each device tracks its own Reader availability and retains its own copy when a matching Cloud link arrives. A later sync must never replace a good download with a failed fetch.

Cloud keeps URLs, article titles, reading estimates, progress and organization. A device can supply missing estimates and sends time remaining with reading progress. Shortcut and MCP saves extract metadata transiently so suggestions can work before a device opens the library. Pasted notes have no publisher to fetch from and continue to sync in full.

Previously hosted copies remain available for recovery, including illustrations in private R2. The [deployment guide](../deployment.md#existing-cloud-libraries) describes the backup checks before any future removal.
