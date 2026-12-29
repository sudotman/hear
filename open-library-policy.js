// What /library may fetch for Hear, shared by the Cloudflare function and the
// dev server: only OpenStax's release file, which says which edition of each
// book is current. It is public but sends no CORS headers. (Wikisource needs
// no proxy: the browser reads its page API directly, in wikisource-book.js.)

const OPENSTAX_RELEASE = "https://openstax.org/rex/release.json";
export const MAX_LIBRARY_BYTES = 4 * 1024 * 1024;

export function librarySource({ source } = {}) {
  if (source !== "openstax") return null;
  return { url: new URL(OPENSTAX_RELEASE), type: /json/i, accept: "application/json" };
}

export function libraryProxyPath({ source }) {
  return `/library?${new URLSearchParams({ source })}`;
}
