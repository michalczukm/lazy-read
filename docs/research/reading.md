# Reading saved articles on iPhone

## Safari Reader

[Safari Reader on iOS 18](https://www.apple.com/newsroom/2024/09/ios-18-is-available-today-making-iphone-more-personal-and-capable-than-ever/) simplifies the current page and offers a summary and contents for longer articles. Hiding individual banners is a separate Safari feature.

## A flow to try in lazy-read

1. Give each saved article one row in the reading list. Try a title, source and estimated minutes. Omit subscriptions.
2. Tap a row to open reader view at the last paragraph read. Hide controls while scrolling and show them again on tap. Include Back, text settings and a [switch to the original](ios.md#switching-between-reader-view-and-the-original).
3. Offer Archive after the final paragraph. Returning to the reading list could restore its previous position.

Start with [lazy-theme v0.1.0 tokens](https://github.com/michalczukm/lazy-theme/blob/v0.1.0/css/tokens.css) for Atkinson Hyperlegible Next, 1.5 line height and a maximum reading width of 65ch. Compare the 1rem body size with 1.125rem on an iPhone. The [design guide](https://github.com/michalczukm/lazy-theme/blob/v0.1.0/DESIGN.md) specifies light by default, explicit dark mode, flat rows and touch targets of at least 48px.

## Suggested acceptance tests

- Open a technical article in reader view and compare it with the original. Check paragraph order, metadata, links, images, inline code and code blocks. If extraction fails, confirm the original link still opens.
- Close midway, enlarge text and reopen. Check that the same paragraph is visible, the controls are reachable with VoiceOver and the article remains in the reading list.
- Open the original of a partially read article. Check both a publisher that allows embedding and one that blocks it. Confirm the reader can reach the publisher, return to the saved paragraph and keep their place in the queue.
- In both themes, check [4.5:1 contrast for normal text](https://www.w3.org/TR/WCAG22/#contrast-minimum), [200% text resizing](https://www.w3.org/TR/WCAG22/#resize-text) and [custom text spacing](https://www.w3.org/TR/WCAG22/#text-spacing) without clipping. At [320 CSS pixels](https://www.w3.org/TR/WCAG22/#reflow), prose should fit horizontally. Any necessary horizontal scrolling should stay inside the code block.
