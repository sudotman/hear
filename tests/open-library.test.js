import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequestGet } from "../functions/library.js";
import { arrangeWikisourceSpine, authorFromDescription, joinVolumes, nestedVolumes, openstaxSections, trimRepeatedHeadings, wikisourceItem } from "../open-library.js";
import { libraryProxyPath, librarySource } from "../open-library-policy.js";
import { bookFromUrl, isBookId, routeForWork } from "../route-utils.js";

afterEach(() => vi.unstubAllGlobals());

describe("Wikisource", () => {
  it("names the work and its author from a search result", () => {
    const item = wikisourceItem({ title: "Treasure Island (1883)", description: "1883 novel by the Scottish author Robert Louis Stevenson" });
    expect(item).toMatchObject({ id: "wikisource:Treasure_Island_(1883)", title: "Treasure Island", author: "Robert Louis Stevenson" });
    expect(authorFromDescription("novel by H. C. McNeile")).toBe("H. C. McNeile");
    expect(authorFromDescription("1866 edition of work")).toBe("");
  });

  it("puts chapters in order and leaves out the export's own pages", () => {
    const spine = [["title", "Title page"], ["c0_Black_Beauty", "Black Beauty"], ["c1_Black_Beauty_25", "121"], ["c2_Black_Beauty_1", "My Early Home"],
      ["c3_Black_Beauty_24", "The Lady Anne"], ["c4_Black_Beauty_26", "How It Ended"], ["about", "About"]]
      .map(([name, title]) => ({ path: `OPS/${name}.xhtml`, title }));
    expect(arrangeWikisourceSpine(spine).map((item) => item.title)).toEqual(["My Early Home", "The Lady Anne", "Chapter 25", "How It Ended"]);
    // A work on a single page is its own front page.
    const single = [{ path: "OPS/title.xhtml", title: "" }, { path: "OPS/c0_Gettysburg_Address.xhtml", title: "Gettysburg Address" }];
    expect(arrangeWikisourceSpine(single).map((item) => item.title)).toEqual(["Gettysburg Address"]);
  });

  it("finds the volumes of a work whose chapters are one level down", () => {
    expect(nestedVolumes(["Volume II", "Volume II/Life", "Volume I", "Volume I/Earth", "Volume I/Dawn"])).toEqual(["Volume I", "Volume II"]);
    expect(nestedVolumes(["Volume IX/a", "Volume V/a", "Volume X/a"])).toEqual(["Volume V", "Volume IX", "Volume X"]);
    // An ordinary book with one annotated chapter isn't in volumes.
    expect(nestedVolumes(["Chapter 1", "Chapter 2", "Chapter 3", "Chapter 3/Notes"])).toEqual([]);
    const volume = (title) => ({ blocks: [{ id: "chapter-1", type: "h2", text: title, sectionId: "chapter-1" }, { id: "block-1", type: "p", text: "x", sectionId: "chapter-1" }] });
    const joined = joinVolumes([volume("One"), volume("Two")]);
    expect(new Set(joined.map((block) => block.id)).size).toBe(4);
    expect(joined.map((block) => block.sectionId)).toEqual(["chapter-1", "chapter-1", "chapter-2", "chapter-2"]);
  });

  it("drops a chapter's printed heading, but not its prose", () => {
    const blocks = [
      { type: "h2", text: "My Early Home" }, { type: "p", text: "CHAPTER I." }, { type: "p", text: "My Early Home." },
      { type: "p", text: "The first place that I can well remember." }, { type: "p", text: "My early home." },
    ];
    expect(trimRepeatedHeadings(blocks).map((block) => block.text)).toEqual(["My Early Home", "The first place that I can well remember.", "My early home."]);
  });
});

describe("OpenStax", () => {
  it("reads the prose sections and skips end-of-chapter exercises", () => {
    const section = (id, type) => ({ id: `${id}@`, title: id, toc_target_type: type });
    vi.stubGlobal("DOMParser", class { parseFromString(text) { return { body: { textContent: text } }; } });
    expect(openstaxSections({ contents: [
      section("preface", "preface"),
      { id: "c1", contents: [section("intro", "intro"), section("one", "numbered-section"), section("quiz", "composite-page")] },
    ] })).toEqual([{ id: "preface", title: "preface" }, { id: "intro", title: "intro" }, { id: "one", title: "one" }]);
  });
});

describe("library proxy", () => {
  it("only reaches Wikisource's exporter and OpenStax's release file", async () => {
    expect(librarySource({ source: "wikisource", page: "Black Beauty" }).url.href).toBe("https://ws-export.wmcloud.org/?format=epub-3&lang=en&page=Black_Beauty&images=false");
    for (const page of ["", "User:Someone", "Special:Export", "a|b", "x".repeat(300)]) expect(librarySource({ source: "wikisource", page })).toBeNull();
    expect(librarySource({ source: "https://example.com" })).toBeNull();
    const refused = await onRequestGet({ request: new Request("https://hear.test/library?source=elsewhere") });
    expect(refused.status).toBe(400);
  });

  it("passes a book on, and refuses a page that isn't one", async () => {
    const respond = (type) => vi.stubGlobal("fetch", async () => new Response("book", { headers: { "content-type": type } }));
    const request = new Request(`https://hear.test${libraryProxyPath({ source: "wikisource", page: "Black_Beauty" })}`);
    respond("application/epub+zip");
    const good = await onRequestGet({ request });
    expect(good.status).toBe(200);
    expect(good.headers.get("Cross-Origin-Resource-Policy")).toBe("same-origin");
    respond("text/html");
    expect((await onRequestGet({ request })).status).toBe(502);
  });
});

describe("book links", () => {
  it("recognises a book's page at each source", () => {
    expect(bookFromUrl("https://standardebooks.org/ebooks/jane-austen/emma")).toEqual({ source: "standard", book: "jane-austen/emma" });
    expect(bookFromUrl("https://www.gutenberg.org/ebooks/1342")).toEqual({ source: "gutenberg", book: "1342" });
    expect(bookFromUrl("https://en.wikisource.org/wiki/Treasure_Island_(1883)")).toEqual({ source: "wikisource", book: "Treasure_Island_(1883)" });
    expect(bookFromUrl("https://openstax.org/details/books/psychology-2e")).toEqual({ source: "openstax", book: "psychology-2e" });
    for (const url of ["https://en.wikisource.org/wiki/Author:Jane_Austen", "https://en.wikipedia.org/wiki/Emma", "https://standardebooks.org/", "emma"]) expect(bookFromUrl(url)).toBeNull();
  });

  it("round-trips through a shared link", () => {
    const params = new URLSearchParams(routeForWork({ source: "wikisource", key: "wikisource:Treasure_Island_(1883)" }).split("?")[1]);
    expect(isBookId(params.get("source"), params.get("book"))).toBe(true);
    expect(isBookId("constructor", "x")).toBe(false);
  });
});
