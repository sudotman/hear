import { MAX_LIBRARY_BYTES, librarySource } from "../open-library-policy.js";

function errorResponse(message, status) {
  return new Response(message, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "text/plain; charset=utf-8",
      "Cross-Origin-Resource-Policy": "same-origin",
    },
  });
}

export async function onRequestGet({ request }) {
  const params = new URL(request.url).searchParams;
  const source = librarySource({ source: params.get("source"), page: params.get("page") });
  if (!source) return errorResponse("Library request not allowed", 400);

  try {
    const upstream = await fetch(source.url, { headers: { Accept: source.accept }, redirect: "follow" });
    const type = upstream.headers.get("content-type") || "";
    if (new URL(upstream.url || source.url).hostname !== source.url.hostname) return errorResponse("Library unavailable", 502);
    if (upstream.status === 404) return errorResponse("That book was not found", 404);
    if (!upstream.ok || !source.type.test(type)) return errorResponse("Library unavailable", 502);
    if (Number(upstream.headers.get("content-length")) > MAX_LIBRARY_BYTES) return errorResponse("That book is too large", 413);
    const bytes = await upstream.arrayBuffer();
    if (bytes.byteLength > MAX_LIBRARY_BYTES) return errorResponse("That book is too large", 413);
    return new Response(bytes, {
      headers: {
        "Cache-Control": "public, max-age=3600, s-maxage=86400",
        "Content-Type": type,
        "Cross-Origin-Resource-Policy": "same-origin",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return errorResponse("Library unavailable", 502);
  }
}
