import { describe, expect, it } from "vitest";
import { todayItems } from "../wikipedia-today.js";
import { formatDuration, formatTime } from "../format.js";
import { arrangeLibrary, countFilters, describeEntry, linksIn } from "../library-view.js";

const entry = (key, extra = {}) => ({ key, title: key, author: "Someone", sourceLabel: "Wikipedia", kind: "article", words: 1000, savedAt: 1, ...extra });
const titles = (list) => list.map((item) => item.entry.title);

describe("My library", () => {
  const described = [
    describeEntry(entry("Ants", { savedAt: 3, words: 500 }), null),
    describeEntry(entry("Bees", { savedAt: 2, words: 9000, kind: "book", author: "Maurice Maeterlinck" }), { word: 900, totalWords: 9000, updatedAt: 50 }),
    describeEntry(entry("Crows", { savedAt: 1, words: 0 }), null),
    describeEntry(entry("Doves", { savedAt: 4, words: 700 }), { word: 700, totalWords: 700, updatedAt: 90 }),
  ];

  it("knows what is new, under way and finished", () => {
    expect(described.map((item) => item.status)).toEqual(["new", "started", "new", "finished"]);
    expect(countFilters(described)).toEqual({ all: 4, articles: 3, books: 1, started: 1, new: 2, finished: 1 });
  });

  it("filters, finds and sorts", () => {
    expect(titles(arrangeLibrary(described))).toEqual(["Doves", "Ants", "Bees", "Crows"]);
    expect(titles(arrangeLibrary(described, { sort: "played" }))).toEqual(["Doves", "Bees", "Ants", "Crows"]);
    // Works of unknown length stay at the end in both directions.
    expect(titles(arrangeLibrary(described, { sort: "shortest" }))).toEqual(["Ants", "Doves", "Bees", "Crows"]);
    expect(titles(arrangeLibrary(described, { sort: "longest" }))).toEqual(["Bees", "Doves", "Ants", "Crows"]);
    expect(titles(arrangeLibrary(described, { filter: "books" }))).toEqual(["Bees"]);
    expect(titles(arrangeLibrary(described, { find: "maeter BEES" }))).toEqual(["Bees"]);
  });

  it("finds each pasted link once", () => {
    expect(linksIn("https://a.example/one\nread https://b.example/two https://a.example/one")).toEqual(["https://a.example/one", "https://b.example/two"]);
    expect(linksIn("ada lovelace")).toEqual([]);
  });

  it("writes lengths and times for long books", () => {
    expect(formatTime(245)).toBe("4:05");
    expect(formatTime(27_730)).toBe("7:42:10");
    expect(formatDuration(14.2)).toBe("14 min");
    expect(formatDuration(460)).toBe("7 hr 40 min");
    expect(formatDuration(120)).toBe("2 hr");
  });

  it("offers today's articles, without tallies and repeats", () => {
    const page = (title, id = 0) => ({ titles: { normalized: title }, namespace: { id } });
    const items = todayItems({ tfa: page("Ice core"), mostread: { articles: [page("Ice core"), page("Deaths in 2026"), page("Main Page", 4), page("Lighthouse")] } });
    expect(items.map((item) => item.key)).toEqual(["wikipedia:en:Ice core", "wikipedia:en:Lighthouse"]);
    expect(items[0].sourceLabel).toBe("Today’s featured article");
  });
});
