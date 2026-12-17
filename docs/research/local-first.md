# Keeping a library on an iPhone

Research for the Local and Cloud interview, checked on 2026-12-17 against commit `68f76ca`. These findings describe the current app and the choices under discussion.

## What survives today

| Reader action | Current behavior | Implication for Local |
| --- | --- | --- |
| Start the app | [Library loading](../../web/useLibrary.ts) checks a server session. [The service worker](../../web/service-worker.js) caches the app shell. | The first choice needs to precede a library request. A cached app shell alone contains no articles. |
| Archive an article | [Offline reconciliation](../../web/offline.ts) keeps both collections' titles and removes the archived text and images from the device. | An archived article must keep its only copy. |
| Sign out or expire | [Session cleanup](../../web/useLibrary.ts) clears downloaded articles. [Position sync](../../web/progress.ts) removes progress for IDs outside the server's library. | A sign-in attempt, timeout, or sign-out in another tab must never erase the local collection. Existing private cloud copies must remain protected. |
| Save from Share | [The Shortcut](../shortcut.md) posts to the cloud using a separate key. [MCP tools](../../server/mcp.ts) operate on that same cloud library. | Neither integration can reach an isolated on-device collection. Changing the mode in one browser cannot recall credentials already issued elsewhere. |

## A saved link and a readable copy

On the four public pages in the [parser comparison](extraction.md) I checked the response to a GET with an unrelated Origin header. All four returned HTTP 200 without an Access-Control-Allow-Origin header. A PWA cannot rely on being able to read an arbitrary publisher's HTML. The current [content security policy](../../web/public/_headers) also limits requests to the app's origin. Relaxing that setting would still leave [opaque responses](https://fetch.spec.whatwg.org/#concept-filtered-response-opaque) unreadable to the parser.

- **On-device import.** An iOS Shortcut can [retrieve a public URL](https://support.apple.com/guide/shortcuts/request-your-first-api-apd58d46713f/ios) or [read the open page in Safari](https://support.apple.com/guide/shortcuts/intro-to-the-run-javascript-on-webpage-action-apd218e2187d/ios) with permission. The installed reader can accept pasted text or a file picked by the owner. A portable copy with illustrations needs the image bytes. Imported markup requires the same care as remote HTML.
- **Assisted import.** If the reader explicitly permits it, an online service can retrieve the page and return the result without creating a cloud library entry. The service would still receive the URL and process the article. Its network, abuse prevention and logging rules would need review.

[WebKit does not support Web Share Target](https://bugs.webkit.org/show_bug.cgi?id=194593). [Safari and an installed Home Screen web app have separate storage](https://webkit.org/blog/14787/webkit-features-in-safari-17-2/#login-cookies). There is also an [open request for external links to launch the installed web app](https://bugs.webkit.org/show_bug.cgi?id=318623). A Shortcut opening a Safari form therefore cannot guarantee a write into the installed reader. A local handoff needs to finish inside the intended installation.

## Sharing into Local mode

These are options for the first release of Local mode. The existing [Cloud Shortcut](../shortcut.md) saves directly to the owner's hosted library and continues to do so even after this phone stops syncing.

| Option | In the source app | In the installed reader | Main trade-off |
| --- | --- | --- | --- |
| A. Paste | Copy the link or selected text | Tap **Paste & Save** or use the system paste command | No setup. The clipboard holds one item at a time. |
| B. Copy for lazy-read | Use a Shortcut to copy the URL, title and article text if available. Fall back to the URL if the app shares only a link. | Paste the copied item and save it to Inbox | May avoid a second request for the article text. Requires a one-time Shortcut setup. |
| C. Save files | Use a Shortcut to save each captured item to a folder in On My iPhone | Pick one or several files to import | The intermediate files survive later copies. They remain outside Inbox until import. |
| D. Native sharing | Send the item to a Share Extension | A native reader can use an App Group shared with the extension | Direct capture requires a signed native component and a storage design shared with the reader. |

[Shortcuts input types](https://support.apple.com/guide/shortcuts/input-types-apd7644168e1/ios) depend on the source. A recognized article can include a title and body. A link from a messaging app may include neither. A copied article does not guarantee local image files. Shortcuts offers [Local Only and Expire At](https://support.apple.com/guide/shortcuts/about-actions-in-complicated-shortcuts-apd081d9d61f/ios) for clipboard contents. [WebKit](https://webkit.org/blog/10855/async-clipboard-api/) requires a user gesture and can present a second system paste prompt. The reader should never silently inspect the clipboard on launch.

Apple documents [Save File and Open URLs](https://support.apple.com/guide/shortcuts/share-actions-apdaf74d75a5/ios) and [shared storage for an app and extension](https://developer.apple.com/library/archive/documentation/General/Conceptual/ExtensibilityPG/ExtensionScenarios.html). A web app can accept files using a [file picker](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/input/file). Verify multi-selection and Shortcut behavior on a physical iPhone before promising either flow.

## Worker experiment

I ran a separate test page and a publisher fixture on different loopback ports in Chromium 150 using agent-browser. The test page permitted cross-origin connections to isolate the browser's CORS rules from the app's current policy. Each request omitted credentials and the referrer. The publisher received all nine fixture requests and replied HTTP 200 to each.

| What the app attempted | Page | Dedicated Web Worker | Service Worker |
| --- | --- | --- | --- |
| Fetch a public page with an explicit CORS grant | Read 282 characters | Read 282 characters | Read 282 characters |
| Fetch the same HTML without the grant | Fetch failed | Fetch failed | Fetch failed |
| Fetch without the grant using no-cors | Opaque, 0 readable bytes | Opaque, 0 readable bytes | Opaque, 0 readable bytes even after a Cache API round trip |
| Fetch the public article on parsing directly | Fetch failed | Fetch failed | Fetch failed |
| Process the same article’s saved HTML offline | 39 paragraphs | 39 paragraphs | 39 paragraphs |

For the last row, the test harness downloaded the article on parsing in advance and supplied the HTML to each context after disabling the browser's network. All three extracted the title and retained the opening and closing paragraphs. Defuddle ran with asynchronous acquisition disabled. The page used DOMParser and the workers used linkedom. Using linkedom in the page initially left the test navigation in the result. Both worker contexts removed it.

A dedicated worker can perform extraction without occupying the interface thread. The service worker can keep the app available offline. Neither gains additional permission to read cross-origin HTML. A [browser fetch failure](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS) may also indicate a network problem. A retry or server-assisted fetch must respect the reader's privacy choice. Chromium does not establish iOS-specific behavior.

## Durability and migration

[IndexedDB](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API) can store article text and image blobs. The [Home Screen exception to ITP](https://webkit.org/tracking-prevention/#home-screen-web-application-domain-exempt-from-itp) does not guarantee permanent retention. [WebKit](https://webkit.org/blog/14403/updates-to-storage-policy/) can reclaim storage, restrict capacity or decline a persistence request. An export that the reader saves to [Files](https://support.apple.com/en-us/102570) could protect against browser data removal. A backup on the same phone still shares the risk of losing the device.

The current [cloud save operation](../../server/articles.ts) assigns new IDs, puts new items first, restores archived duplicates and retrieves fresh content. Replaying a list of URLs could reverse its order, expose archived items to MCP and lose the version of the text that a paragraph position refers to. A transfer needs to preserve the saved version, archive status, media, order and progress and tolerate interruption without losing the source.

These are documentation and HTTP checks. A physical iPhone test is still needed for a Shortcut handoff, cold offline launch, a large export and restoration into a fresh installation.
