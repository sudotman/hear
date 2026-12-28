// The Articles tab before anything is searched: Wikipedia's featured article
// of the day, then what people are reading. Loaded when the tab is opened.
import { fetchWithTimeout } from "./fetch-utils.js";

const LIMIT = 24;

export function todayItems(feed, lang = "en") {
  const pages = [feed?.tfa, ...(feed?.mostread?.articles || [])];
  const seen = new Set();
  return pages.flatMap((page) => {
    const title = page?.titles?.normalized || page?.normalizedtitle;
    if (!title || seen.has(title) || (page.namespace?.id ?? 0) !== 0 || page.type === "disambiguation") return [];
    // Lists and running tallies don't read aloud.
    if (/^(?:deaths in|list of|lists of|\d{4} in)\b/i.test(title)) return [];
    seen.add(title);
    return [{
      key: `wikipedia:${lang}:${title}`,
      kind: "article",
      lang,
      title,
      author: "Wikipedia contributors",
      description: page.description || "Wikipedia article",
      image: page.thumbnail?.source || "",
      source: "wikipedia",
      sourceLabel: page === feed.tfa ? "Today’s featured article" : "Wikipedia",
      sourceUrl: page.content_urls?.desktop?.page || "",
      catalogItem: null,
    }];
  }).slice(0, LIMIT);
}

export async function fetchToday({ lang = "en", signal, now = new Date() } = {}) {
  // Wikipedia's day is UTC, and a new day's feed can take a while to appear.
  for (const daysAgo of [0, 1]) {
    const day = new Date(now.getTime() - daysAgo * 86_400_000).toISOString().slice(0, 10).replaceAll("-", "/");
    const response = await fetchWithTimeout(`https://${lang}.wikipedia.org/api/rest_v1/feed/featured/${day}`, { signal }, 15_000);
    const items = response.ok ? todayItems(await response.json(), lang) : [];
    if (items.length > 1) return items;
  }
  return [];
}
