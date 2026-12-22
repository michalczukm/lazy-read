# Using lazy-read

On iPhone, add the site to your Home Screen and start from that icon. Safari and the installed reader have separate storage.

## Choose a library

- **Local** keeps your library in this installation without an account.
- **Cloud** syncs links, titles, reading estimates, Inbox and Archive membership, Up next, reading progress and pasted text. The save-only [iPhone Shortcut](shortcut.md) and authorized [MCP clients](mcp.md) work only with Cloud.

Both modes save changes on this device first. Read downloaded articles, paste text, search and organize offline. Open the app online to finish downloads and sync Cloud changes.

## Save articles

Choose **Share → Copy** in Safari or another app, then **Paste & Save** in Inbox. iOS may ask you to allow the paste. To paste manually, use **Article URL** or **Plain text**, then **Save**. Pasted text uses its first line as the title and has no publisher page.

Save a public HTTPS link and wait for it to appear in Inbox. At that point the link is safe on this device. You can save another link or close the app while it downloads. Return to the app online to resume interrupted downloads and finish Cloud sync. If you see **Reader unavailable**, open **Original**, tap **Retry** or paste the text.

Each device downloads its own Reader text and images. A publisher may change or remove a page between downloads. Older articles already stored in Cloud remain available there. For new links, export a backup before signing out or clearing site data to keep a copy of the page you read.

In either mode, the device tries the publisher first. If a page or image is blocked, **Assisted import** sends the full article URL to the server for a one-time fetch. This helper stores no article data. Cloud still syncs the saved link and metadata. Assistance is on by default. Uncheck it at setup or in **Settings** to prevent those requests. The helper never receives pasted text.

## Pick a read

New articles enter **Recently saved**. Swipe right on a recently saved row to add it to **Up next**, or drag its handle. Swipe left to open the deletion confirmation. **Cancel** keeps the article in place. Drag again to reorder or move the article back. The **…** menu offers the same actions by keyboard. Each article appears once in Inbox. Saving a link again keeps its place or restores it from Archive.

Rows show source, estimated reading time and age. Check for **Available offline** in Inbox and Archive. **Text only** means images are missing. **Online only** needs a connection. Search covers both collections and tolerates typos and omitted Polish accents in titles.

Scroll to hide the toolbar and tap to reveal it. Use **Aa** for text size and spacing. **Original** opens the live page online. Returning to Reader keeps your place. Archiving preserves progress.

## Back up and restore

iOS can reclaim storage. Clearing site data, reinstalling or losing your phone can erase a Local library and unsynced changes.

1. In either mode, choose **Settings → Library backup → Export backup**. Save the **unencrypted ZIP** in Files and keep a private copy off the phone. Anyone with the file can read it.
2. In Local only, choose **Settings → Library backup → Restore backup**. Select the original ZIP and check the Inbox and Archive counts.
3. Choose **Restore local library** for an empty library. **Replace local library** permanently replaces existing articles. Export them first or choose **Cancel**. Restoring leaves Cloud untouched.

The ZIP includes links, saved text, images, Up next order and progress. It excludes credentials. Unavailable or pending links need **Retry** after restore. Missing downloads for a ready article block export. In Cloud, try **Settings → Sync now**.

Each ZIP can hold up to 256 MiB, 10,000 articles and 20,000 files including the manifest (up to 8 MiB), article files and images. Each Reader copy allows 1.5 MB of formatted text and metadata plus up to eight images (1.5 MB each, 6 MB combined). Large backups need free memory and storage.

## Move a Local library to Cloud

1. While online, choose **Settings → Enable cloud sync**, enter the owner password and tap **Preview transfer**. Check additions and matches. You can **Cancel** before anything uploads.
2. Choose **This device** or **Cloud** if pasted notes differ or only one entry is archived. For matching web links this device keeps its own download, even if you choose the Cloud location. For Cloud deletions, choose **Keep as new** or **Remove from this device too**.
3. Tap **Transfer and sync** to merge the whole library. Your Up next order comes first, then remaining Cloud priorities. For matching web links and identical notes, you resume at the farther paragraph. For different notes, you keep the position in the version you chose. After the transfer, Cloud saves your place even when you scroll back.

If interrupted, the device stays Local. Cloud may already contain some uploads. Preview again before retrying.

## Leave Cloud

Use Cloud only on a trusted device. After 30 days, sync pauses while reading and editing continue. Tap **Sign in again** to resume.

- **Settings → Stop syncing on this device → Keep local copy** syncs and checks downloads before switching to Local. Stay online. If downloads are incomplete, check your connection and free space, then try again.
- **Sign out** clears the library and downloads from this device. Sync pending edits first and back up any web copies you want to keep.

Both actions leave the Cloud library, Shortcut key and MCP connections active. The Shortcut continues saving to Cloud.
