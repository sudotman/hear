import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequestGet } from "../functions/library.js";
import { authorFromDescription, openstaxSections, wikisourceItem } from "../open-library.js";
import { libraryProxyPath, librarySource } from "../open-library-policy.js";
import { arrangeSections, chapterTitle, contentsFromLinks, contentsFromTitles, createPacer, trimRepeatedHeadings } from "../wikisource-book.js";
import { bookFromUrl, isBookId, routeForWork } from "../route-utils.js";

afterEach(() => vi.unstubAllGlobals());

describe("Wikisource", () => {
  it("names the work and its author from a search result", () => {
    const item = wikisourceItem({ title: "Treasure Island (1883)", description: "1883 novel by the Scottish author Robert Louis Stevenson" });
    expect(item).toMatchObject({ id: "wikisource:Treasure_Island_(1883)", title: "Treasure Island", author: "Robert Louis Stevenson" });
    expect(authorFromDescription("novel by H. C. McNeile")).toBe("H. C. McNeile");
    expect(authorFromDescription("1866 edition of work")).toBe("");
  });

  it("takes the contents from the front page's links, in reading order", () => {
    const link = (path, text, row = "") => ({ href: `./${path}`, text, row });
    const links = [link("Black_Beauty/25#pageindex_125", "121"), link("Black_Beauty/1", "My Early Home"), link("Black_Beauty/24", "The Lady Anne"),
      link("Black_Beauty/25", "Reuben Smith"), link("Black_Beauty/25#note", "again"), link("Black_Beauty/Contents", "Contents"), link("Black_Beauty/Index_of_Names", "Index of Names"),
      link("Author:Anna_Sewell", "Anna Sewell"), link("Black_Beauty_(film)/1", "1"), link("Black_Beauty/%E0%A4%A", "broken"), { href: "//example.com/Black_Beauty/2", text: "x" }];
    expect(contentsFromLinks(links, ["Black Beauty"])).toEqual([
      { page: "Black Beauty/1", title: "My Early Home" }, { page: "Black Beauty/24", title: "The Lady Anne" }, { page: "Black Beauty/25", title: "Reuben Smith" },
    ]);
    // Links may still use the name the work had before it was moved.
    expect(contentsFromLinks([link("Poems_(Coates)/Volume_I", "Volume I")], ["Poems (Coates 1916)", "Poems (Coates)"])).toHaveLength(1);
  });

  it("names a chapter by its title rather than its number", () => {
    expect(chapterTitle({ text: "I.", row: "I. The Old Sea Dog at the “Admiral Benbow” 1" }, "Treasure Island (1883)/Chapter 1")).toBe("The Old Sea Dog at the “Admiral Benbow”");
    expect(chapterTitle({ text: "I go to Bristol", row: "I go to Bristol 54" }, "Treasure Island (1883)/Chapter 7")).toBe("I go to Bristol");
    expect(chapterTitle({ text: "One", row: "One Two Three" }, "War_and_Peace/Book_1")).toBe("Two Three");
    expect(chapterTitle({ text: "IV", row: "IV 27" }, "The Time Machine/Chapter 4")).toBe("Chapter 4");
  });

  it("orders chapters by number when the front page links to none", () => {
    const pages = ["A/Chapter IX", "A/Chapter V", "A/Chapter X", "A/Notes", "A/Chapter V/Extra", "B/Chapter I"];
    expect(contentsFromTitles(pages, "A").map((entry) => entry.title)).toEqual(["Chapter V", "Chapter IX", "Chapter X"]);
  });

  it("opens up volumes, and keeps a chapter that only has a note beneath it", () => {
    const text = (count) => [{ type: "p", text: "word ".repeat(count) }];
    const child = (page, title) => ({ page, title });
    const pages = new Map([
      ["W", { title: "W", blocks: text(20), children: [child("W/V1", "Volume I"), child("W/V2", "Volume II"), child("W/Gone", "Gone")] }],
      ["W/V1", { title: "W/V1", blocks: text(30), children: [child("W/V1/1", "Chapter 1"), child("W/V1/Life", "Life")] }],
      ["W/V1/1", { title: "W/V1/1", blocks: text(400), children: [child("W/V1/1/Map", "The Map")] }],
      ["W/V1/1/Map", { title: "W/V1/1/Map", blocks: text(9), children: [] }],
      ["W/V1/Life", { title: "W/V1/Life", blocks: text(9), children: [] }],
      ["W/V2", { title: "W/V2", blocks: text(50), children: [] }],
    ]);
    expect(arrangeSections("W", pages).map((section) => section.title)).toEqual(["Volume I · Chapter 1", "The Map", "Life", "Volume II"]);
  });

  it("drops a chapter's printed heading, but not its prose", () => {
    const trim = (lines, ...names) => trimRepeatedHeadings(lines.map((text) => ({ type: "p", text })), ...names).map((block) => block.text);
    expect(trim(["CHAPTER I.", "My Early Home.", "The first place that I can well remember.", "My early home."], "My Early Home"))
      .toEqual(["The first place that I can well remember.", "My early home."]);
    expect(trim(["Treasure Island.", "Part I.", "THE OLD BUCCANEER.", "CHAPTER I.\nThe Old Sea Dog", "Squire Trelawney asked me."], "The Old Sea Dog", "Treasure Island"))
      .toEqual(["Squire Trelawney asked me."]);
    expect(trim(["“Come in!”", "He came in.", "They sat."], "A Visit")).toEqual(["“Come in!”", "He came in.", "They sat."]);
    expect(trim(["Chapter 1"], "Chapter 1")).toEqual(["Chapter 1"]);
  });

  it("keeps to Wikimedia's limits: a few at once, so many a minute, and a pause when told", async () => {
    let time = 0;
    let running = 0;
    let most = 0;
    const starts = [];
    const pacer = createPacer({ atOnce: 3, perMinute: 10, now: () => time, sleep: async (delay) => { time += delay; } });
    const task = async () => {
      starts.push(time);
      running += 1;
      most = Math.max(most, running);
      await Promise.resolve();
      running -= 1;
    };
    await Promise.all(Array.from({ length: 25 }, () => pacer.run(task)));
    expect(starts).toHaveLength(25);
    expect(most).toBeLessThanOrEqual(3);
    for (const start of starts) expect(starts.filter((other) => other >= start && other < start + 60_000).length).toBeLessThanOrEqual(10);
    const before = time;
    pacer.holdFor(30_000);
    await pacer.run(task);
    expect(starts.at(-1)).toBeGreaterThanOrEqual(before + 30_000);
    // A task that fails, or is cancelled, makes room for the next.
    await expect(pacer.run(async () => { throw new Error("no"); })).rejects.toThrow("no");
    await expect(pacer.run(task, { signal: AbortSignal.abort(new Error("stopped")) })).rejects.toThrow("stopped");
    await pacer.run(task);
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
  it("only reaches OpenStax's release file", async () => {
    expect(librarySource({ source: "openstax" }).url.href).toBe("https://openstax.org/rex/release.json");
    for (const source of ["wikisource", "https://example.com", undefined]) expect(librarySource({ source })).toBeNull();
    const refused = await onRequestGet({ request: new Request("https://hear.test/library?source=elsewhere") });
    expect(refused.status).toBe(400);
  });

  it("passes the file on, and refuses an answer that isn't one", async () => {
    const respond = (type) => vi.stubGlobal("fetch", async () => new Response("{}", { headers: { "content-type": type } }));
    const request = new Request(`https://hear.test${libraryProxyPath({ source: "openstax" })}`);
    respond("application/json");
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
