# Will the reader keep the whole article?

On 2026-12-16 I compared [Mozilla Readability](https://github.com/mozilla/readability) 0.6.0 and [Defuddle](https://github.com/kepano/defuddle) 0.19.13 on the same four public pages. The most useful finding was a misleading success. Readability returned the Apple headline and over 11,000 characters, yet lost most of the long paragraphs.

## Paragraphs retained

| Page | Readability | Defuddle | Other observations |
| --- | ---: | ---: | --- |
| Technical article on parsing | 30/30 | 30/30 | Both kept four images and the code block. Defuddle repeated part of the title. |
| [WebKit storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/) | 16/16 | 16/16 | Both kept two preformatted examples. |
| [Apple Newsroom on iOS 18](https://www.apple.com/newsroom/2024/09/ios-18-is-available-today-making-iphone-more-personal-and-capable-than-ever/) | 3/14 | 14/14 | Readability left 13 navigation elements and zero images. Defuddle kept 18 images and zero navigation elements. |
| [Polish Wikipedia on e-readers](https://pl.wikipedia.org/wiki/Czytnik_ksi%C4%85%C5%BCek_elektronicznych) | 12/12 | 12/12 | Defuddle removed square brackets around reference numbers. Both returned 17 images. |

### Method and limits

Fetch the HTML once per page. For each parser, create a fresh document with linkedom 0.18.15 on Node 24.22.1 and supply the original URL. Use the first article element, falling back to main and then body, as the source for comparison. Count paragraphs longer than 80 characters after collapsing whitespace. Look for each complete paragraph in the extracted text. For Wikipedia allow numbered references with or without brackets. Five paragraphs differed only in citation formatting.

This small sample checks lost prose. It cannot establish completeness across websites or measure usability. Short paragraphs, duplicated text, order, captions, links and code formatting need separate checks. Scripts on the source pages did not run.

## Local Worker check

The same four URLs were submitted to the Shortcut endpoint of a local Worker using temporary D1 and R2 storage. The test harness forwarded public HTTP requests to the publishers and DNS resolver. All four entries reached reader view. The Worker detected framing restrictions on Apple and WebKit. Chromium displayed all four illustrations from the parsing article at a 390px viewport. The Apple result still included a media contact footer.

To bound each import, the reader currently tries up to eight distinct illustration URLs with a 1.5 MB per-image limit and 6 MB total. The browser decodes accepted images. Missing illustrations can leave only captions or alt text. Production CPU and memory use, live network behavior on Cloudflare and physical iPhone sharing remain unverified.

## Implications for lazy-read

- Try Defuddle first on representative pages in the target runtime. Include a short post, a long technical article and an access prompt. Keep a direct link to the original and make extraction failure recoverable.
- Distinguish saving the link from preparing reader view. An interruption between the two should leave a usable entry. Retry on that entry so the reading list stays stable.
- Treat imported HTML as untrusted. [Readability's security guidance](https://github.com/mozilla/readability#security) calls for independent sanitization and a restrictive content security policy. Apply the same standard to either parser. Preserve useful headings, links, lists, images, captions and code while excluding active content.

## Cloudflare fit

The local lazy-diet project uses a Worker, D1 and private R2 media. Its authentication and import notes cover session protection, bounded fetches, redirect checks and rejected inputs. Its service worker intentionally clears saved data, so its offline behavior cannot be reused for a reader that retains articles.

- A [Worker](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/) can guard the API and any web assets. [D1](https://developers.cloudflare.com/d1/) can keep list order, source URLs, progress, extraction state and bounded article text. Its [2,000,000-byte row limit](https://developers.cloudflare.com/d1/platform/limits/) also applies to individual strings. [R2 behind the Worker](https://developers.cloudflare.com/r2/api/workers/workers-api-usage/) is a candidate for saved images or larger objects.
- Public page retrieval needs bounded response sizes and timeouts, destination checks on every redirect and isolation from the reader's credentials. [Browser Run](https://developers.cloudflare.com/browser-run/quick-actions/markdown-endpoint/) can render and convert a page if plain HTML lacks content. The paragraph comparison above did not evaluate it.
- If processing continues after the save response, [waitUntil](https://developers.cloudflare.com/workers/runtime-apis/context/#waituntil) gives an HTTP Worker up to 30 additional seconds. Store the link before acknowledging it and allow interrupted work to be retried. [Queues](https://developers.cloudflare.com/queues/reference/delivery-guarantees/) is an option if reliable background delivery is needed. A repeated delivery must be safe.
