// What /library may fetch for Hear, shared by the Cloudflare function and the
// dev server. Both upstreams are public but send no CORS headers:
// - Wikisource's own EPUB exporter (one request for a whole book, where the
//   page API would need one per chapter and rate-limits that), and
// - OpenStax's release file, which says which edition of each book is current.

const WIKISOURCE_EXPORT = "https://ws-export.wmcloud.org/";
const OPENSTAX_RELEASE = "https://openstax.org/rex/release.json";
export const MAX_LIBRARY_BYTES = 40 * 1024 * 1024;

export function validWikisourcePage(page) {
  const title = String(page || "").trim();
  // No other namespaces (User:, Index:…), and none of MediaWiki's illegal
  // title characters.
  return title.length > 0 && title.length <= 240
    && !/[<>[\]{}|#\u0000-\u001f]/.test(title)
    && !/^(?:[\w ]+ talk|talk|user|index|page|portal|author|file|template|category|help|special|wikisource|mediawiki|module|translation):/i.test(title.replaceAll("_", " "))
    ? title
    : "";
}

export function librarySource({ source, page } = {}) {
  if (source === "openstax") return { url: new URL(OPENSTAX_RELEASE), type: /json/i, accept: "application/json" };
  if (source !== "wikisource") return null;
  const title = validWikisourcePage(page);
  if (!title) return null;
  const url = new URL(WIKISOURCE_EXPORT);
  url.searchParams.set("format", "epub-3");
  url.searchParams.set("lang", "en");
  url.searchParams.set("page", title.replaceAll(" ", "_"));
  url.searchParams.set("images", "false");
  return { url, type: /epub/i, accept: "application/epub+zip" };
}

export function libraryProxyPath({ source, page = "" }) {
  const params = new URLSearchParams({ source });
  if (page) params.set("page", page);
  return `/library?${params}`;
}
