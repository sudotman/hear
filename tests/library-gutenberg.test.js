import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchGutenbergCatalog, gutenbergItemFromGutendex, gutenbergOpdsSearchUrl } from "../library.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Project Gutenberg catalog", () => {
  it("maps Gutendex metadata into Hear library items", () => {
    expect(gutenbergItemFromGutendex({
      id: 1727,
      title: "The Odyssey",
      authors: [{ name: "Butler, Samuel" }],
      summaries: ["An ancient voyage home."],
      bookshelves: ["Classics"],
      subjects: ["Epic poetry"],
      languages: ["en"],
      formats: { "image/jpeg": "https://example.com/cover.jpg" },
    })).toEqual({
      id: "gutenberg:1727",
      gutenbergId: "1727",
      source: "gutenberg",
      sourceLabel: "Project Gutenberg",
      title: "The Odyssey",
      author: "Samuel Butler",
      description: "An ancient voyage home.",
      image: "https://example.com/cover.jpg",
      sourceUrl: "https://www.gutenberg.org/ebooks/1727",
      downloadUrl: "",
      categories: ["Classics", "Epic poetry"],
      language: "en",
    });
  });

  it("searches Gutenberg's own OPDS catalog by downloads, paging by 25", () => {
    const search = gutenbergOpdsSearchUrl({ query: "odyssey", page: 3 });
    expect(search.origin).toBe("https://www.gutenberg.org");
    expect(search.pathname).toBe("/ebooks/search.opds/");
    expect(search.searchParams.get("query")).toBe("odyssey");
    expect(search.searchParams.get("sort_order")).toBe("downloads");
    expect(search.searchParams.get("start_index")).toBe("51");

    const topic = gutenbergOpdsSearchUrl({ topic: "mystery" });
    expect(topic.searchParams.get("query")).toBe("s.mystery");
    expect(topic.searchParams.has("start_index")).toBe(false);
  });

  it("falls back to Gutendex when the Gutenberg feed fails", async () => {
    const fetchMock = vi.fn(async (resource) => {
      const url = new URL(resource);
      if (url.origin === "https://www.gutenberg.org") return new Response("", { status: 503 });
      return new Response(JSON.stringify({
        results: [{ id: 1727, title: "The Odyssey", authors: [{ name: "Homer" }] }],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "warn").mockImplementation(() => {});

    await expect(fetchGutenbergCatalog({ query: "odyssey", page: 2 })).resolves.toMatchObject([
      { id: "gutenberg:1727", title: "The Odyssey", author: "Homer" },
    ]);

    const fallback = fetchMock.mock.calls.map(([resource]) => new URL(resource))
      .filter((url) => url.origin === "https://gutendex.com");
    expect(fallback.map((url) => url.searchParams.get("search"))).toContain("odyssey");
    expect(fallback.map((url) => url.searchParams.get("topic"))).toContain("odyssey");
    expect(fallback.every((url) => url.searchParams.get("page") === "2")).toBe(true);
  });
});
