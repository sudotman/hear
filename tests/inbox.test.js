import { expect, test } from "vitest";
import { strToU8, zipSync } from "fflate";
import { classifyShare, decodeMhtml, decodeSharePayload, textWork } from "../inbox.js";

const file = (name, type = "") => ({ name, type, size: 10 });
const words = (count) => Array.from({ length: count }, (_, index) => `word${index}`).join(" ");

test("shared links are fetched, wherever the share sheet put them", () => {
  expect(classifyShare({ url: "https://en.wikipedia.org/wiki/Ada_Lovelace" }))
    .toEqual({ kind: "link", url: "https://en.wikipedia.org/wiki/Ada_Lovelace" });
  // Android apps often put the link in the text field after the title.
  expect(classifyShare({ text: "Ada Lovelace - Wikipedia https://en.m.wikipedia.org/wiki/Ada_Lovelace." }))
    .toEqual({ kind: "link", url: "https://en.m.wikipedia.org/wiki/Ada_Lovelace" });
});

test("a long shared passage is read as text, keeping its link", () => {
  const share = classifyShare({ text: `${words(80)} https://example.com/story` });
  expect(share.kind).toBe("text");
  expect(share.url).toBe("https://example.com/story");
  expect(share.text).not.toContain("https://");
});

test("short text with no link becomes a topic to look up", () => {
  expect(classifyShare({ text: "Photosynthesis" })).toEqual({ kind: "topic", topic: "Photosynthesis" });
  expect(classifyShare({})).toEqual({ kind: "empty" });
});

test("shared files are sorted into documents, saved pages and text", () => {
  expect(classifyShare({ files: [file("book.epub")] }).kind).toBe("document");
  expect(classifyShare({ files: [file("paper", "application/pdf")] }).kind).toBe("document");
  expect(classifyShare({ files: [file("Ada Lovelace.mhtml", "multipart/related")] }).kind).toBe("page");
  expect(classifyShare({ files: [file("page.html")] }).kind).toBe("page");
  expect(classifyShare({ files: [file("notes.txt", "text/plain")] }).kind).toBe("text-file");
  expect(classifyShare({ files: [file("photo.jpg", "image/jpeg")] }).kind).toBe("unsupported");
});

test("MHTML saved pages yield their HTML and original address", () => {
  const archive = [
    "From: <Saved by Blink>",
    "Snapshot-Content-Location: https://en.wikipedia.org/wiki/Ada_Lovelace",
    "MIME-Version: 1.0",
    'Content-Type: multipart/related; type="text/html"; boundary="----MultipartBoundary--abc"',
    "",
    "------MultipartBoundary--abc",
    "Content-Type: text/html",
    "Content-Transfer-Encoding: quoted-printable",
    "Content-Location: https://en.wikipedia.org/wiki/Ada_Lovelace",
    "",
    '<html><body><p class=3D"lead">Ada Lovelace was an English mathem=',
    "atician — caf=C3=A9.</p></body></html>",
    "------MultipartBoundary--abc--",
  ].join("\r\n");
  const page = decodeMhtml(archive);
  expect(page.url).toBe("https://en.wikipedia.org/wiki/Ada_Lovelace");
  expect(page.html).toContain('<p class="lead">Ada Lovelace was an English mathematician');
  expect(page.html).toContain("café");
});

test("shared text becomes a playable work without the network", () => {
  const work = textWork({
    text: "The first paragraph is here.[1] It continues.\n\nA second   paragraph follows.",
    url: "https://www.example.com/essay",
  });
  expect(work.kind).toBe("article");
  expect(work.source).toBe("local");
  expect(work.sourceLabel).toBe("Shared from example.com");
  expect(work.title).toBe("The first paragraph is here.");
  expect(work.blocks.map((block) => block.text)).toEqual([
    "The first paragraph is here. It continues.",
    "A second paragraph follows.",
  ]);
  expect(textWork({ text: work.blocks.map((block) => block.text).join("\n\n") }).key).toBe(work.key);
  expect(textWork({ text: "an unpunctuated passage that runs on well past the length of any sensible title for it" }).title)
    .toBe("an unpunctuated passage that runs on well past the length of any…");
});

test("Send to Hear shortcut payloads decode from zip, JSON and URL-encoded JSON", () => {
  const payload = { title: "Ada Lovelace", url: "https://en.wikipedia.org/wiki/Ada_Lovelace", html: "<h1>Ada</h1><p>Text — é</p>", text: "" };
  const zipped = Buffer.from(zipSync({ "share.json": strToU8(JSON.stringify(payload)) })).toString("base64");
  expect(decodeSharePayload(`#hear=${zipped}`)).toEqual(payload);
  expect(decodeSharePayload(`hear:${zipped}`)).toEqual(payload);
  expect(decodeSharePayload(`#share=${encodeURIComponent(JSON.stringify(payload))}`)).toEqual(payload);
  expect(decodeSharePayload(JSON.stringify({ text: "Just a passage" }))).toEqual({ title: "", url: "", html: "", text: "Just a passage" });
  expect(decodeSharePayload("https://example.com/not-a-payload")).toBeNull();
  expect(decodeSharePayload("#hear=")).toBeNull();
});

test("an article sent as HTML is read as a saved page", () => {
  const html = `<article><h1>Ada</h1>${"<p>Augusta Ada King was a mathematician.</p>".repeat(10)}</article>`;
  expect(classifyShare({ html, url: "https://example.com/a" })).toEqual({ kind: "page-html", html, url: "https://example.com/a" });
});

test("the hand-built shortcut's url/title/html fragment decodes, even with an unencoded title", () => {
  const html = "<h1>Ada</h1><p>Text & more — é</p>";
  expect(decodeSharePayload(`#url=https://example.com/a?x=1&y=2&title=Cats & Dogs&html=${encodeURIComponent(html)}`))
    .toEqual({ url: "https://example.com/a?x=1&y=2", title: "Cats & Dogs", html, text: "" });
  expect(decodeSharePayload("#url=https%3A%2F%2Fen.wikipedia.org%2Fwiki%2FArt"))
    .toEqual({ url: "https://en.wikipedia.org/wiki/Art", title: "", html: "", text: "" });
});
