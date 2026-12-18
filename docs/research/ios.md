# Saving an article from an iPhone

Research checked on 2026-12-16. The key distinction is where the save action appears after tapping Share. For the current Local and Cloud workflows, see the [reader guide](../reader.md).

| Option | What the reader sees | What installation involves |
| --- | --- | --- |
| Web app alone | A reader on the Home Screen. Links can be pasted inside it. | Safari can [open a Home Screen site as a web app](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/). [Safari on iOS lacks Web Share Target](https://github.com/mdn/browser-compat-data/blob/main/manifests/webapp/share_target.json), so installing the web app alone cannot add it to the Share sheet. |
| Web app with an iOS Shortcut | An action called “Save to lazy-read” in Share. It can send the link without opening the reader. | Add a Shortcut once and enable [Show in Share Sheet](https://support.apple.com/guide/shortcuts/run-a-shortcut-from-another-app-apd163eb9f95/ios). The source app must offer compatible input. [Get Contents of URL](https://support.apple.com/guide/shortcuts/request-your-first-api-apd58d46713f/10.0/ios/27) can send the URL as JSON in a POST request. |
| Native iOS app with a Share Extension | A share destination with the containing app's icon. Visibility depends on supported input types and the user's Share settings. | [Apple bundles the extension inside an app](https://developer.apple.com/library/archive/documentation/General/Conceptual/ExtensibilityPG/ExtensionCreation.html). The same signing requirements apply if the native app accompanies a web reader. |

## Private distribution

- [Xcode Personal Team](https://developer.apple.com/support/compare-memberships/) profiles expire after seven days. The app must then be rebuilt and reinstalled. Development builds on an iPhone require [Developer Mode](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device).
- The [Apple Developer Program](https://developer.apple.com/support/enrollment/) costs USD 99 per year with regional pricing. [Ad Hoc distribution](https://developer.apple.com/help/account/provisioning-profiles/create-an-ad-hoc-provisioning-profile/) targets registered devices and needs a [valid provisioning profile](https://developer.apple.com/documentation/technotes/tn3125-inside-code-signing-provisioning-profiles). [TestFlight](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/) builds expire after up to 90 days.
- The current development host runs Linux x86_64 and has no Xcode. A native release needs a macOS build and signing environment. The web option can reuse the [lazy-theme CSS and local fonts](https://github.com/michalczukm/lazy-theme/tree/v0.1.0) directly. Native controls would need a mapping of the theme's colors, type and spacing.

## Recommendations to verify on a real device

1. Try sharing from Safari and another app that shares a URL as text. Confirm one save, a visible result and a return to the source app. Check the behavior with a repeated link, revoked access and no network.
2. For direct saves, give the Shortcut a revocable credential scoped to saving links. Keep it out of shared templates and URLs. Confirm the save only after the server has stored the link. Treat article extraction as a separate outcome.
3. Test a cold launch in airplane mode after downloading articles. [WebKit can evict locally stored data](https://webkit.org/blog/14403/updates-to-storage-policy/). Check which articles are available on the current device and keep a recoverable copy in a backup or in Cloud.

These are documentation findings and proposed checks. Physical iPhone verification is pending.

## Authorizing a save from Share

The Share sheet passes the selected link to a compatible action. [WebKit's request to support receiving shares in web apps](https://bugs.webkit.org/show_bug.cgi?id=194593) is still open. A Shortcut supplies the action. The private library still needs to establish who can add links.

With direct saving, the Shortcut makes its own request to lazy-read. A save-only key lets the reader stay in the source app. Without a key, the Shortcut could open a form with the link prefilled. The reader would sign in if needed and tap “Save”. Opening the form alone should never change the library. Safari and the installed web app can have separate sessions.

If a Shortcut uses a personal save key, the owner can paste it once during setup. [Apple's import questions](https://support.apple.com/pl-pl/guide/shortcuts/apdf330fd3a0/ios) clear the configured field when sharing the Shortcut. Use a single text field with no default value and check an exported copy before sharing. Someone who can edit the installed Shortcut may still see its key.

The proposed key authorizes one operation. Submitting a URL follows the same duplicate rules as saving from the app, including restoring an archived article. A generic acknowledgement such as “Saved” avoids revealing whether a URL was already in the library. Revocation should stop further saves without signing the owner out of the web app.

## Switching between reader view and the original

The original is the live page at the publisher's URL. The reader can preserve its own reading progress while the original is open. The [same-origin policy](https://developer.mozilla.org/en-US/docs/Web/Security/Same-origin_policy) limits access to the page inside a cross-origin frame, including its scroll position.

Two of the four pages from the [extraction comparison](extraction.md) returned [X-Frame-Options: SAMEORIGIN](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/X-Frame-Options) on 2026-12-16. Apple Newsroom and WebKit would block a frame inside lazy-read. The response headers for the parsing article and Polish Wikipedia showed no explicit frame restriction. A publisher can also restrict embedding with [CSP frame-ancestors](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/frame-ancestors). These observations apply to those responses only.

- If embedding, load a sandboxed frame only after the reader selects the original. Display the publisher's domain and a direct link outside the frame. An [iframe can fire a load event even on failure](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe#error_and_load_event_behavior), so the link should be available from the start. Respect the publisher's restrictions. Keep a way back to reader view even when the frame fails.
- A direct link is also viable by itself. [Apple demonstrates](https://developer.apple.com/videos/play/wwdc2023/10120/?time=439) that an out-of-scope link in an iPhone Home Screen app opens in Safari View Controller. Check behavior on the target iPhone, including returning to the same paragraph after closing the system view.
- Offline, a live original may be unavailable even while the downloaded reader view works. A screenshot or PDF would represent an earlier copy and would need to be labelled as such.

## Offline availability

[Safari on iOS lacks Background Sync](https://github.com/mdn/browser-compat-data/blob/main/api/SyncManager.json). A save through a Shortcut can reach Cloudflare while the Home Screen app is closed. Open or resume the app online to download the new article. Indicate which articles have reached this device and distinguish an unreadable link from a download that is still pending.

[WebKit separates Home Screen storage from Safari](https://webkit.org/tracking-prevention/#home-screen-web-application-domain-exempt-from-itp). For a real offline test, sync inside the installed app, close it, enable airplane mode and reopen an article that has never been read on this device. Record progress, restore the network and check that another client can resume at that paragraph.
