# Using lazy-read

On iPhone, add the site to your Home Screen and start from that icon. Safari and the installed reader have separate storage.

## Choose a library

- **Local** keeps your library in this installation without an account.
- **Cloud** syncs links, titles, reading estimates, Inbox and Archive membership, Up next, reading progress and existing notes. The save-only [iPhone Shortcut](shortcut.md) and authorized [MCP clients](mcp.md) work only with Cloud.

Both modes save changes on this device first. Read downloaded articles, save links, search and organize offline. Open the app online to finish downloads and sync Cloud changes.

## Sign in to Cloud

Choose **Cloud → Sign in**. Use Google or email and password on the WorkOS page. During the pilot, open your invitation first. Use the same verified email on each device. Check the email in Settings before connecting your tools. Use the password recovery link on the sign-in page if needed.

Each account starts empty. If you used the shared password, export a [backup](#back-up-and-restore) and keep it private. Old Cloud installations can choose **Keep local copy** to keep the articles on that device. To start from a ZIP, restore it in an empty Local installation, then enable Cloud below. Replace the old Shortcut key and reconnect MCP clients once.

## Save articles

Choose **Share → Copy** in Safari or another app. In the installed reader, paste the public HTTPS link into **Article URL** and tap **Save**. You can still read, sync and back up plain-text notes saved in earlier versions.

Once the link appears in Inbox, it is saved on this device. You can save another link or close the app while it downloads. Return to the app online to resume interrupted downloads and finish Cloud sync. If you see **Reader unavailable**, open **Original** or tap **Retry**.

Each device downloads its own Reader text and images. A publisher may change or remove a page between downloads. Older articles already stored in Cloud remain available there. For new links, export a backup before signing out or clearing site data to keep a copy of the page you read.

In either mode, the device tries the publisher first. If a page or image is blocked, **Assisted import** sends the full article URL to the server for a one-time fetch. This helper stores no article data. Cloud still syncs the saved link and metadata. Assistance is on by default. Uncheck it at setup or in **Settings** to prevent those requests.

Reader keeps a static preview and a **View on Flourish** link for supported public Flourish charts. Downloading a preview can contact Flourish. You can pinch to zoom in on small labels. Use the link online to explore the interactive chart. Some publishers, including EY, also supply descriptions that Reader keeps with the figures.

Reader shows a note when an image download fails. For missing illustrations, open the article’s **…** menu while online and tap **Download images**. This checks the publisher again and can use Assisted import once for missing files. If the article still matches, the reader adds missing images and can replace empty “Open image description” controls in older copies with the actual descriptions. It preserves your progress and existing images. Some older Cloud transfers renumbered images. If their positions cannot be matched safely, the saved copy stays unchanged.

## Pick a read

New articles enter **Recently saved**. On a touchscreen, hold a title until it lifts, then drag it. With a mouse, drag the title directly. Drop it into **Up next** where you want to read it, or drag it back to **Recently saved** to return it to its place by date. Release outside both sections or press **Escape** to cancel.

You can also swipe right or choose **… → Add to Up next**. In **Up next**, open an article’s **…** menu and choose **Move up** or **Move down**. Choose **… → Unpin** to return an article to **Recently saved**. Each article appears once in Inbox. Saving a link again keeps its place or restores it from Archive.

Swipe left or choose **… → Delete** to open the confirmation. **Undo** reverses the latest list change for six seconds. Each confirmed deletion has its own six-second window, even if you make another change. The device keeps the article and its reading progress until the window closes. If you close the app first, it finishes pending deletions when you return.

Article titles appear above the source, estimated reading time and age. Lazy-read checks the icon declared by the publisher during download and caches it on this device. For older saves it tries `/favicon.ico`. When the browser blocks that request and Assisted import is on, the helper receives only the site address. It can check the public homepage and a linked blog index for an icon. A site initial stands in for missing icons. Pasted text uses a document icon.

**Available offline** means the saved copy is on the device. Some publisher images may be missing. Open illustrated articles to check them before going offline. **Text only** means images are missing. **Online only** needs a connection. Search covers both collections and tolerates typos and omitted Polish accents in titles.

Scroll to hide the toolbar and tap to reveal it. Use **Aa** for text size and spacing. **Original** opens the live page online. Returning to Reader keeps your place. Archiving preserves progress.

## Choose a reading theme

Open **Settings → Theme** or tap **Aa** in Reader view. Choose Light, Dark, Gruvbox Dark, Nord, Solarized Dark or Dracula. The picker stays open so you can compare colors on the same paragraph. The theme applies throughout lazy-read. The publisher controls the **Original**.

Tap the sun to switch to Light. Tap the moon to restore your preferred dark theme, initially Dark. Each dark theme you pick becomes your preferred dark theme. Choosing Light keeps it.

The device saves each choice immediately, even offline. Text size and line spacing stay on this device. Cloud syncs both theme choices together. When you first connect or confirm a transfer, you get the Cloud choice if one exists. Otherwise, Cloud uses a theme you explicitly chose on this device. Previewing or cancelling a transfer leaves both choices alone.

On reconnect, sign-in or **Settings → Sync now**, an offline choice uploads if Cloud hasn't changed. If another device updated the theme in the meantime, you get its choice. You can pick again after sync. Stopping sync keeps your current colors. Signing out discards pending theme changes without changing those colors.

## Back up and restore

iOS can reclaim storage. Clearing site data, reinstalling or losing your phone can erase a Local library and unsynced changes.

1. In either mode, choose **Settings → Library backup → Export backup**. Save the **unencrypted ZIP** in Files and keep a private copy off the phone. Anyone with the file can read it.
2. In Local only, choose **Settings → Library backup → Restore backup**. Select the original ZIP and check the Inbox and Archive counts.
3. Choose **Restore local library** for an empty library. **Replace local library** permanently replaces existing articles. Export them first or choose **Cancel**. Restoring leaves Cloud untouched.

The ZIP includes links, saved text, images, Up next order and progress. It excludes credentials. Unavailable or pending links need **Retry** after restore. Missing downloads for a ready article block export. In Cloud, try **Settings → Sync now**.

Each ZIP can hold up to 256 MiB, 10,000 articles and 20,000 files including the manifest (up to 8 MiB), article files and images. Reader gives charts and diagrams priority over photos when choosing downloads. Each Reader copy allows 1.5 MB of formatted text and metadata plus up to eight images (1.5 MB each, 6 MB combined). For direct downloads, the device can resize source images up to 8 MB to fit these limits. Assisted import accepts images up to 1.5 MB each. Large backups need free memory and storage.

## Move a Local library to Cloud

1. While online, choose **Settings → Enable cloud sync**, tap **Sign in to preview** and sign in. Check the destination email, additions and matches. You can **Cancel** before anything uploads.
2. Choose **This device** or **Cloud** if pasted notes differ or only one entry is archived. For matching web links this device keeps its own download, even if you choose the Cloud location. For Cloud deletions, choose **Keep as new** or **Remove from this device too**.
3. Tap **Transfer and sync** to merge the whole library. Your Up next order comes first, then remaining Cloud priorities. For matching web links and identical notes, you resume at the farther paragraph. For different notes, you keep the position in the version you chose. After the transfer, Cloud saves your place even when you scroll back.

If interrupted, the device stays Local. Cloud may already contain some uploads. Preview again before retrying.

## Leave Cloud

Use Cloud only on a trusted device. After at most 90 days, or sooner if the session becomes inactive or access is suspended, sync pauses while reading and editing continue. Tap **Sign in again** with the same account to resume. To change readers, sign out first. Anyone who can unlock this device may be able to read downloaded articles.

- **Settings → Stop syncing on this device → Keep local copy** syncs and checks downloads before switching to Local. Stay online. If downloads are incomplete, check your connection and free space, then try again.
- **Sign out** clears the library and downloads from this device. Sync pending edits first and back up any web copies you want to keep. Your theme stays on this device. Signing out discards an unsynced theme change from the upload queue.

Both actions leave the Cloud library, Shortcut key and MCP connections active. The Shortcut continues saving to Cloud.
