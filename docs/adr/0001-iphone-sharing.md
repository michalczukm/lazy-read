# Use a Home Screen web app and an iOS Shortcut

The reader accepts a one-time Shortcut setup to save a link from the iPhone Share sheet. [Safari lacks Web Share Target](../research/ios.md), so the Shortcut supplies the save action and the web app provides the reader with lazy-theme. This avoids signing and distributing a native app, at the cost of a separate setup step and a Share action instead of an app icon in the sharing row.

The Shortcut sends the URL directly to the private library using a revocable save-only key. This lets the reader stay in the source app even when the browser session has expired. The key permits the usual save behavior, including restoring a previously archived URL, and grants no access to read the library.
