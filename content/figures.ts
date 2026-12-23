import type { parseHTML } from "linkedom";

type Page = ReturnType<typeof parseHTML>["document"];

export function prepareFigures(document: Page) {
  const charts = new Map<ReturnType<Page["querySelector"]>, Page["body"]>();
  for (const embed of document.querySelectorAll(".flourish-embed[data-src]")) {
    const id = /^visualisation\/(\d{1,16})(?:\?\d+)?$/.exec(embed.getAttribute("data-src")!)?.[1];
    if (!id) continue;
    const url = "https://public.flourish.studio/visualisation/" + id + "/";
    const fallback = embed.querySelector("noscript img[src]");
    const image = document.createElement("img");
    image.src = fallback?.getAttribute("src") || url + "thumbnail";
    image.alt = fallback?.getAttribute("alt") || "Chart";
    const link = document.createElement("a");
    link.href = url;
    link.textContent = "View on Flourish";
    const chart = document.createElement("p");
    chart.append(image, " ", link);
    const next = embed.closest(".upHtmlApp")?.nextElementSibling;
    if (next) charts.set(next, chart);
    embed.replaceWith(chart);
  }

  // Defuddle strips attributes, so carry the origin of generated labels through parsing as unique text.
  const description = "Image description " + crypto.randomUUID();
  // EY reuses the same aria-controls ID for every chart and for unrelated disclosures.
  for (const reference of document.querySelectorAll(".up-article-reference")) {
    const button = reference.querySelector("button[aria-controls]");
    const panel = reference.querySelector(".up-article-reference__content");
    if (!panel || !panel.id || panel.id !== button?.getAttribute("aria-controls") ||
        !button.textContent?.includes("Open image description")) continue;
    const text = panel.textContent?.trim();
    if (!text) continue;
    const chart = charts.get(reference.closest(".upArticleReference"));
    const paragraph = chart ?? document.createElement("p");
    const label = document.createElement("strong");
    label.textContent = description;
    if (chart) paragraph.append(" ");
    paragraph.append(label, " " + text);
    reference.replaceWith(paragraph);
  }
  return description;
}
