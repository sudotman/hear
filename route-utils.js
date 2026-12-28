export function routeForWork(work, pathname = "/") {
  const params = new URLSearchParams();
  if (work?.source === "wikipedia") {
    params.set("lang", work.lang || "en");
    params.set("title", work.title);
  } else if (work?.source === "web" && work.sourceUrl) {
    params.set("url", work.sourceUrl);
  } else if (work?.source === "standard") {
    params.set("source", "standard");
    params.set("book", String(work.key || "").replace(/^standard:/, ""));
  } else if (work?.source === "gutenberg") {
    params.set("source", "gutenberg");
    params.set("book", String(work.key || "").replace(/^gutenberg:/, ""));
  } else if (["collection", "wikisource", "openstax"].includes(work?.source)) {
    params.set("source", work.source);
    params.set("book", String(work.key || "").replace(/^\w+:/, ""));
  }
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}

export function routeStateForWork(work) {
  return { view: "reader", work: work?.key || null };
}

export function libraryRouteState() {
  return { view: "library" };
}

// My library, the page that lists every saved work.
export function savedRouteState() {
  return { view: "saved" };
}

const BOOK_IDS = {
  standard: /^[\w-]+(?:\/[\w.-]+)+$/,
  gutenberg: /^\d+$/,
  collection: /^[a-z0-9-]{1,80}$/,
  wikisource: /^[^\u0000-\u001f<>[\]{}|#]{1,240}$/,
  openstax: /^[\w-]{1,160}$/,
};

export function isBookId(source, book) {
  return Boolean(Object.hasOwn(BOOK_IDS, source || "") && BOOK_IDS[source].test(book || ""));
}

// A link to a book's page at one of Hear's sources, as { source, book }.
export function bookFromUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, "");
  const path = url.pathname.replace(/\/+$/, "");
  let found = null;
  if (host === "standardebooks.org") found = ["standard", path.match(/^\/ebooks\/([^/]+\/.+?)(?:\/text\/.*|\/text)?$/)?.[1]];
  else if (host === "gutenberg.org") found = ["gutenberg", path.match(/^\/(?:ebooks|files|cache\/epub)\/(\d+)/)?.[1]];
  else if (host === "openstax.org") found = ["openstax", path.match(/^\/(?:details\/)?books\/([\w-]+)/)?.[1]];
  else if (/^en(?:\.m)?\.wikisource\.org$/.test(host)) {
    try {
      found = ["wikisource", decodeURIComponent(path.match(/^\/wiki\/(.+)$/)?.[1] || "").replaceAll(" ", "_")];
    } catch {
      return null;
    }
    // Author:, Portal: and the like list works; they aren't one.
    if (/^[A-Z][a-z]+(?:_talk)?:[^_]/.test(found[1])) return null;
  }
  return found && isBookId(...found) ? { source: found[0], book: found[1] } : null;
}
