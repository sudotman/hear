import { expect, test } from "@playwright/test";
import { strToU8, zipSync } from "fflate";

const browserErrors = new WeakMap();

async function mockWikipedia(page) {
  const imageBytes = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  await page.route("**/w/rest.php/v1/page/**/html", (route) => route.fulfill({
    contentType: "text/html",
    body: `<section data-mw-section-id="0"><p>A short opening paragraph suitable for listening.</p></section>
      <section data-mw-section-id="1"><h2>Background</h2><p>A second paragraph provides enough copy to build the player.</p></section>`,
  }));
  await page.route("**/api/rest_v1/page/summary/**", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({
      title: "Test Work",
      description: "A local browser-test fixture",
      thumbnail: {
        source: "https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Test_Work.jpg/320px-Test_Work.jpg",
        width: 320,
        height: 240,
      },
      content_urls: { desktop: { page: "https://en.wikipedia.org/wiki/Test_Work" } },
    }),
  }));
  await page.route("https://upload.wikimedia.org/**", (route) => route.fulfill({
    contentType: "image/png",
    body: imageBytes,
  }));
  await page.route("**/w/rest.php/v1/search/page**", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ pages: ["Test Work", "Second Work"].map((title) => ({ key: title.replace(" ", "_"), title, description: `About ${title}` })) }),
  }));
  await page.route("**/api/rest_v1/feed/featured/**", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({
      tfa: { titles: { normalized: "Featured Work" }, namespace: { id: 0 }, description: "Today’s pick" },
      mostread: { articles: [{ titles: { normalized: "Popular Work" }, namespace: { id: 0 } }, { titles: { normalized: "Deaths in 2026" }, namespace: { id: 0 } }] },
    }),
  }));
}

// Speech that starts at once and ends when the test says so.
async function mockSpeech(page) {
  await page.addInitScript(() => {
    class TestUtterance {
      constructor(text) {
        this.text = text;
      }
    }
    let current = null;
    window.isSpeaking = () => Boolean(current);
    window.finishUtterance = () => {
      const finished = current;
      current = null;
      finished?.onend?.();
    };
    Object.defineProperty(window, "SpeechSynthesisUtterance", { configurable: true, value: TestUtterance });
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: {
        paused: false,
        cancel() { current = null; },
        pause() { this.paused = true; },
        resume() { this.paused = false; },
        getVoices() { return []; },
        speak(utterance) {
          current = utterance;
          setTimeout(() => utterance.onstart?.(), 0);
        },
        addEventListener() {},
      },
    });
  });
}

const GUTENBERG_FEED = (entry) => `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:dcterms="http://purl.org/dc/terms/">${entry}</feed>`;

async function mockGutenbergBook(page) {
  const cors = { "Access-Control-Allow-Origin": "*" };
  await page.route("https://www.gutenberg.org/ebooks/search.opds/**", (route) => route.fulfill({
    headers: cors,
    contentType: "application/atom+xml",
    body: GUTENBERG_FEED('<entry><id>https://www.gutenberg.org/ebooks/1727.opds</id><title>The Odyssey</title><content type="text">Homer</content></entry>'),
  }));
  await page.route("https://www.gutenberg.org/ebooks/1727.opds", (route) => route.fulfill({
    headers: cors,
    contentType: "application/atom+xml",
    body: GUTENBERG_FEED('<entry><title>The Odyssey</title><author><name>Homer</name></author><dcterms:language>en</dcterms:language></entry>'),
  }));
  const coverBytes = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  await page.route(/\/cover\?url=/, (route) => route.fulfill({
    contentType: "image/png",
    body: coverBytes,
  }));
  await page.route("https://api.github.com/search/repositories**", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ items: [{ name: "Test_1727", full_name: "GITenberg/Test_1727", default_branch: "main" }] }),
  }));
  await page.route("https://api.github.com/repos/GITenberg/Test_1727/git/trees/main**", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ tree: [{ type: "blob", path: "1727-h/1727-h.htm" }] }),
  }));
  await page.route("https://raw.githubusercontent.com/GITenberg/Test_1727/main/1727-h/1727-h.htm", (route) => route.fulfill({
    contentType: "text/html",
    body: `<h1>The Odyssey</h1>
      <h2>BOOK I</h2>
      <p>
        The first narrative passage is long enough
        to read aloud without becoming separate rows.
      </p>
      <p>
        The second narrative passage continues the public-domain story
        without preserving the HTML file's cosmetic wrapping. <a href="#linknote-1" id="linknoteref-1"><small>1</small></a>
      </p>
      <p>The third narrative passage makes this a valid listening edition.</p>
      <h2>FOOTNOTES:</h2>
      <p class="foot">1 (return)<br>Notes must not become listening copy.</p>`,
  }));
}

function standardEpubFixture() {
  const files = {
    mimetype: strToU8("application/epub+zip"),
    "META-INF/container.xml": strToU8(`<?xml version="1.0"?>
      <container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0">
        <rootfiles><rootfile full-path="epub/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
      </container>`),
    "epub/content.opf": strToU8(`<?xml version="1.0"?>
      <package xmlns="http://www.idpf.org/2007/opf" unique-identifier="book-id" version="3.0">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:identifier id="book-id">test-pride</dc:identifier>
          <dc:title>Pride and Prejudice</dc:title>
          <dc:creator>Jane Austen</dc:creator>
          <dc:language>en</dc:language>
        </metadata>
        <manifest>
          <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
          <item id="chapter" href="text/chapter-1.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine><itemref idref="chapter"/></spine>
      </package>`),
    "epub/nav.xhtml": strToU8(`<?xml version="1.0"?>
      <html xmlns="http://www.w3.org/1999/xhtml"><body><nav><ol><li><a href="text/chapter-1.xhtml">I</a></li></ol></nav></body></html>`),
    "epub/text/chapter-1.xhtml": strToU8(`<?xml version="1.0"?>
      <html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
        <body><section epub:type="chapter">
          <h2>I</h2>
          <p>The opening paragraph<a href="endnotes.xhtml#note-1" id="noteref-1" role="doc-noteref" epub:type="noteref">1</a> contains enough words to make this a readable fixture chapter for the parser.</p>
          <blockquote epub:type="z3998:letter">
            <p>I would have thanked you before, my dear aunt, and this letter must appear exactly once.</p>
            <footer><p>Yours sincerely, etc.</p></footer>
          </blockquote>
          <p>The closing paragraph also contains enough words to keep the fixture useful and realistic.</p>
        </section></body>
      </html>`),
  };
  return Buffer.from(zipSync(files));
}

async function mockStandardBook(page) {
  await page.route("https://standardebooks.org/ebooks/jane-austen/pride-and-prejudice", (route) => route.fulfill({
    contentType: "text/html",
    body: `<title>Pride and Prejudice, by Jane Austen</title>
      <meta name="description" content="A carefully produced public-domain edition.">
      <h1 property="schema:name">Pride and Prejudice</h1>
      <div property="schema:author"><span property="schema:name">Jane Austen</span></div>
      <a property="schema:contentUrl" href="/downloads/pride-and-prejudice.epub">EPUB</a>`,
  }));
  await page.route("https://standardebooks.org/downloads/pride-and-prejudice.epub?source=feed", (route) => route.fulfill({
    contentType: "application/epub+zip",
    body: standardEpubFixture(),
  }));
}

const COLLECTION_ORIGIN = "https://shelf.satyam.lol";

// The default collection (github.com/sudotman/shelf), served with CORS like
// GitHub Pages so it loads under Hear's cross-origin isolation.
async function mockCollection(page) {
  const cors = { "Access-Control-Allow-Origin": "*" };
  const coverBytes = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  const book = {
    id: "pride-and-prejudice",
    title: "Pride and Prejudice",
    author: "Jane Austen",
    authors: ["Jane Austen"],
    description: "A comedy of manners.",
    language: "en",
    format: "epub",
    kind: "book",
    file: "files/pride-and-prejudice.epub",
    cover: "covers/pride.jpg",
    size: 4096,
    sha256: "f00d",
    shelfLabel: "Novels",
    tags: ["classics"],
    subjects: [],
    listenable: true,
  };
  await page.route(`${COLLECTION_ORIGIN}/catalog.json`, (route) => route.fulfill({
    headers: cors,
    contentType: "application/json",
    body: JSON.stringify({
      version: 1,
      title: "Satyam’s collection",
      owner: "Satyam",
      description: "Books worth keeping.",
      url: `${COLLECTION_ORIGIN}/`,
      books: [
        book,
        // Short works (usually PDFs) are articles to the reader; same file, curated title.
        { ...book, id: "a-short-essay", title: "A Short Essay", author: "Ralph Waldo Emerson", kind: "article", sha256: "beef" },
        { ...book, id: "scanned-notes", format: "pdf", file: "files/scanned-notes.pdf", listenable: false },
      ],
    }),
  }));
  await page.route(`${COLLECTION_ORIGIN}/files/pride-and-prejudice.epub`, (route) => route.fulfill({
    headers: cors,
    contentType: "application/epub+zip",
    body: standardEpubFixture(),
  }));
  await page.route(`${COLLECTION_ORIGIN}/covers/pride.jpg`, (route) => route.fulfill({
    headers: cors,
    contentType: "image/png",
    body: coverBytes,
  }));
}

// Play starts speech a moment after the click.
const speaking = (page) => expect.poll(() => page.evaluate(() => window.isSpeaking())).toBe(true);

test.beforeEach(async ({ page }) => {
  const errors = [];
  browserErrors.set(page, errors);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await mockWikipedia(page);
  await mockCollection(page);
});

test.afterEach(async ({ page }) => {
  expect(browserErrors.get(page) || []).toEqual([]);
});

test("keeps neural models idle until explicit download consent", async ({ page }) => {
  const modelRequests = [];
  const unrelatedCatalogRequests = [];
  page.on("request", (request) => {
    if (/huggingface|\.onnx(?:\?|$)|voices\.bin/i.test(request.url())) modelRequests.push(request.url());
    if (/gutendex\.com\/books\/?(?:\?|$)/i.test(request.url())) unrelatedCatalogRequests.push(request.url());
  });

  await page.goto("/?lang=en&title=Test%20Work");
  await expect(page.getByRole("heading", { name: "Test Work", level: 1 })).toBeVisible();
  await expect(page.locator("#active-model-label")).toContainText("System voice");
  await expect(page.locator("#article-image")).toBeVisible();
  await expect(page.locator("#article-image")).toHaveAttribute("src", /^https:\/\/upload\.wikimedia\.org\//);
  expect(modelRequests).toEqual([]);
  expect(unrelatedCatalogRequests).toEqual([]);

  await page.locator("#voice-button").click();
  const engines = page.locator("#engine-options [data-engine]");
  await expect(engines).toHaveCount(3);
  await expect(engines.first()).toHaveAttribute("aria-checked", "true");
  await expect(engines.first()).toContainText("System voice");
  await expect(page.locator("#model-variants")).toBeHidden();

  await page.locator('#engine-options [data-engine="kitten"]').click();
  await expect(page.locator('#engine-options [data-engine="kitten"]')).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("#active-model-label")).toContainText("KittenML/kitten-tts-2-nano · int8 · WASM");
  await expect(page.locator("#kitten-voice-row")).toBeVisible();

  // Variants stay tucked away and list only the selected engine's options.
  await page.locator("#model-variants summary").click();
  const variants = page.locator("#model-options [data-model-choice]:visible");
  await expect(variants).toHaveCount(3);
  await expect(page.locator("#model-options [data-model-choice^='kitten:onnx-community']")).toHaveCount(0);
  await page.locator('[data-model-choice="kitten:KittenML/kitten-tts-2-pico"]').click();
  await expect(page.locator("#kitten-voice-select option")).toHaveCount(4);
  expect(modelRequests).toEqual([]);

  await page.locator("#preview-voice").click();
  await expect(page.locator("#neural-sheet")).toBeVisible();
  await expect(page.locator("#voice-sheet")).not.toHaveAttribute("open", "");
  await expect(page.locator("#neural-download-model")).toContainText("Kitten");
  await expect(page.locator("#neural-download-size")).not.toHaveText("—");
  expect(modelRequests).toEqual([]);
});

test("offers a return to the current passage after scrolling away", async ({ page }) => {
  await mockSpeech(page);
  await page.goto("/?lang=en&title=Test%20Work");
  await page.locator("#seek-range").evaluate((range) => {
    range.value = "350";
    range.dispatchEvent(new Event("input", { bubbles: true }));
    range.dispatchEvent(new Event("change", { bubbles: true }));
  });
  // Pressing play brings the current passage into view; then scroll away.
  await page.locator("#play-button").click();
  await speaking(page);
  await expect(page.locator("#article-copy .is-speaking")).toBeInViewport();
  // Room to scroll in, however short the fixture is.
  await page.addStyleTag({ content: "#reader footer { margin-top: 200vh; }" });
  await page.waitForTimeout(500);
  await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" }));

  await expect(page.locator("#jump-to-current")).toBeVisible();
  await page.locator("#jump-to-current").click();
  await expect(page.locator("#jump-to-current")).toBeHidden();
  await expect.poll(() => page.locator("#article-copy .is-speaking").evaluate((block) => {
    const rect = block.getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= window.innerHeight;
  })).toBe(true);
});

test("marks the sentence being read inside the speaking paragraph", async ({ page }) => {
  await mockSpeech(page);
  await mockWikipedia(page);
  await page.route("**/w/rest.php/v1/page/**/html", (route) => route.fulfill({
    contentType: "text/html",
    body: `<section data-mw-section-id="0"><p>The first sentence opens. Dr. Watson speaks the second one. A third ends it.</p></section>`,
  }));

  const highlighted = () => page.evaluate(() => {
    const ranges = [...(CSS.highlights.get("hear-sentence") || [])];
    return ranges.map((range) => range.toString()).join("|");
  });

  await page.goto("/?lang=en&title=Test%20Work");
  test.skip(!(await page.evaluate(() => typeof Highlight === "function" && "highlights" in CSS)), "No CSS Custom Highlight API");
  await page.locator("#play-button").click();
  await speaking(page);
  await expect.poll(highlighted).toBe("");

  await page.evaluate(() => window.finishUtterance());
  await expect.poll(highlighted).toBe("The first sentence opens.");
  await expect(page.locator("#article-copy .is-speaking")).toHaveCount(1);

  await page.evaluate(() => window.finishUtterance());
  await expect.poll(highlighted).toBe("Dr. Watson speaks the second one.");
  await expect(page.locator("#article-copy p.is-speaking")).toHaveText(
    "The first sentence opens. Dr. Watson speaks the second one. A third ends it.",
  );
});

test("opens a Gutenberg book from its mirrored text", async ({ page }) => {
  await mockGutenbergBook(page);

  await page.goto("/?source=gutenberg&book=1727");

  await expect(page.getByRole("heading", { name: "The Odyssey", level: 1 })).toBeVisible();
  await expect(page.locator("#article-image")).toBeVisible();
  await expect(page.locator("#article-image")).toHaveAttribute("src", /\/cover\?url=/);
  await expect(page.locator("#source-link")).toHaveAttribute("href", "https://www.gutenberg.org/ebooks/1727");
  await expect(page.locator("#article-copy > p")).toHaveCount(3);
  await expect(page.locator("#article-copy > p").first()).toHaveText(
    "The first narrative passage is long enough to read aloud without becoming separate rows.",
  );
  await expect(page.locator("#article-copy")).not.toContainText("FOOTNOTES");
  await expect(page.locator("#article-copy")).not.toContainText("Notes must not become listening copy.");
  await expect(page.locator("#article-copy")).not.toContainText(/story\s+1/);
});

test("does not repeat paragraphs nested inside EPUB blockquotes", async ({ page }) => {
  await mockStandardBook(page);

  await page.goto("/?source=standard&book=jane-austen/pride-and-prejudice");

  await expect(page.getByRole("heading", { name: "Pride and Prejudice", level: 1 })).toBeVisible();
  await expect(page.locator("#article-copy > p")).toHaveCount(4);
  await expect(page.locator("#article-copy > p").filter({ hasText: "I would have thanked you before" })).toHaveCount(1);
  await expect(page.locator("#article-copy")).toContainText("Yours sincerely, etc.");
  await expect(page.locator("#article-copy > p").first()).toHaveText(/^The opening paragraph contains enough words/);
});

test("shows the personal collection and opens its books from a shareable link", async ({ page }) => {
  const shelfRequests = [];
  page.on("request", (request) => {
    if (request.url().startsWith(COLLECTION_ORIGIN)) shelfRequests.push(new URL(request.url()).pathname);
  });
  await page.route("https://standardebooks.org/ebooks**", (route) => route.fulfill({
    contentType: "text/html",
    body: '<div class="ebooks-list"></div>',
  }));
  await page.route("https://gutendex.com/books/?**", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ results: [] }),
  }));

  await page.goto("/");
  // The collection is one of the catalogue's sources, not a shelf of its own.
  await expect(page.locator("#collection-source")).toBeVisible();
  await expect(page.locator("#discovery-hint")).toContainText("Satyam’s collection");
  await expect(page.locator("#collection-site-link")).toBeHidden();

  await page.locator("#collection-source").click();
  await expect(page.locator("#collection-source")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#catalog-title")).toHaveText("Satyam’s collection");
  await expect(page.locator("#collection-eyebrow")).toHaveText("Kept by Satyam");
  await expect(page.locator("#collection-site-link")).toBeVisible();
  const card = page.locator("#book-grid").getByRole("button", { name: "Open Pride and Prejudice by Jane Austen" });
  await expect(card.locator("img")).toBeVisible();
  await expect(page.locator("#catalog-status")).toContainText("2 works from Satyam’s collection");
  await expect(page.locator("#catalog-status")).toContainText("1 more can be read on the shelf");

  // An article from the collection opens from the collection, not Wikipedia.
  const wikipediaRequests = [];
  page.on("request", (request) => {
    if (/wikipedia\.org/.test(request.url())) wikipediaRequests.push(request.url());
  });
  await page.locator("#book-grid").getByRole("button", { name: "Open A Short Essay by Ralph Waldo Emerson" }).click();
  await expect(page.getByRole("heading", { name: "A Short Essay", level: 1 })).toBeVisible();
  await expect(page.locator("#article-kicker")).toHaveText("From Satyam’s collection");
  expect(wikipediaRequests).toEqual([]);
  await page.locator("#library-button").click();

  await card.click();
  await expect(page.getByRole("heading", { name: "Pride and Prejudice", level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\?source=collection&book=pride-and-prejudice$/);
  await expect(page.locator("#article-kicker")).toHaveText("Satyam’s collection · listening edition");
  await expect(page.locator("#source-link")).toHaveAttribute("href", `${COLLECTION_ORIGIN}/#pride-and-prejudice`);
  await expect(page.locator("#article-image")).toHaveAttribute("src", `${COLLECTION_ORIGIN}/covers/pride.jpg`);
  await expect(page.locator("#article-copy")).not.toContainText("paragraph1");
  // Playwright's WebKit on Windows and Linux ships without Media Session.
  if (await page.evaluate(() => "mediaSession" in navigator)) {
    await expect.poll(() => page.evaluate(() => navigator.mediaSession.metadata?.title)).toBe("Pride and Prejudice");
  }

  // One download per book; reopening from the link uses the prepared copy.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Pride and Prejudice", level: 1 })).toBeVisible();
  expect(shelfRequests.filter((path) => path.endsWith(".epub"))).toHaveLength(2);
});

test("makes books and articles obvious from the homepage and displays catalog covers", async ({ page }) => {
  await mockGutenbergBook(page);
  await page.route("https://standardebooks.org/ebooks**", (route) => route.fulfill({
    contentType: "text/html",
    body: '<div class="ebooks-list"></div>',
  }));
  await page.goto("/");
  await expect(page.getByRole("tab", { name: "Books" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("button", { name: "Open The Odyssey by Homer" }).locator("img")).toBeVisible();

  await page.getByRole("tab", { name: "Articles" }).click();
  await expect(page.getByRole("searchbox", { name: "Open an article or search Wikipedia" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Set up the share shortcut" })).toBeVisible();

  await page.getByRole("tab", { name: "Books" }).click();
  await page.getByRole("button", { name: "Open The Odyssey by Homer" }).click();
  await expect(page.getByRole("heading", { name: "The Odyssey", level: 1 })).toBeVisible();
  await expect(page.locator("#article-image")).toBeVisible();
});

test("browser Back restores the reader after visiting the library", async ({ page }) => {
  await page.goto("/?lang=en&title=Test%20Work");
  await expect(page.locator("#reader")).toBeVisible();
  await page.locator("#library-button").click();
  await expect(page.locator("#start-view")).toBeVisible();
  await page.goBack();
  await expect(page.locator("#reader")).toBeVisible();
  await expect(page).toHaveURL(/title=Test/);
});

test("reapplies the saved speaking rate after reloads and new audio resources", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("hearwiki:rate", "1.3");
  });
  await page.goto("/?lang=en&title=Test%20Work");

  await expect(page.locator("#rate-button")).toHaveText("1.3×");
  await expect.poll(() => page.locator("#media-audio").evaluate((audio) => ({
    defaultRate: audio.defaultPlaybackRate,
    rate: audio.playbackRate,
  }))).toEqual({ defaultRate: 1.3, rate: 1.3 });

  await page.locator("#media-audio").evaluate((audio) => {
    audio.defaultPlaybackRate = 1;
    audio.playbackRate = 1;
    audio.dispatchEvent(new Event("loadedmetadata"));
  });
  await expect.poll(() => page.locator("#media-audio").evaluate((audio) => ({
    defaultRate: audio.defaultPlaybackRate,
    rate: audio.playbackRate,
  }))).toEqual({ defaultRate: 1.3, rate: 1.3 });
});

test("mobile player controls meet a 44px touch target", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "webkit-mobile", "Mobile WebKit-only layout check");
  await page.goto("/?lang=en&title=Test%20Work");
  await expect(page.locator("#player")).toBeVisible();
  for (const selector of ["#back-button", "#play-button", "#forward-button", "#chapters-button", "#voice-button", "#rate-button"]) {
    const box = await page.locator(selector).boundingBox();
    expect(box, `${selector} should be laid out`).not.toBeNull();
    expect(box.width, `${selector} width`).toBeGreaterThanOrEqual(44);
    expect(box.height, `${selector} height`).toBeGreaterThanOrEqual(44);
  }
});

test("saves articles to My library without opening them, and undoes a removal", async ({ page }) => {
  await page.goto("/?view=library");
  await expect(page.getByRole("heading", { name: "My library", level: 1 })).toBeVisible();
  await expect(page.locator("#saved-empty")).toBeVisible();

  await page.locator("#save-query").fill("work");
  await page.locator("#save-query").press("Enter");
  await page.getByRole("button", { name: "Save Test Work to My library" }).click();
  const row = page.locator("#saved-list .saved-row");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Not started");
  // Still on the page, with the result marked as saved.
  await expect(page.locator("#reader")).toBeHidden();
  await expect(page.getByRole("button", { name: "Test Work is in My library. Remove it" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#saved-count")).toHaveText("1");

  await page.getByRole("button", { name: "Remove Test Work from My library" }).click();
  await expect(row).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row).toHaveCount(1);

  // It was saved with its text, so it opens with no connection to Wikipedia.
  await page.route("**/w/rest.php/v1/page/**/html", (route) => route.abort());
  await page.reload();
  await page.locator("#saved-list .saved-open").click();
  await expect(page.getByRole("heading", { name: "Test Work", level: 1 })).toBeVisible();
  await page.goBack();
  await expect(page.locator("#saved-view")).toBeVisible();
});

test("keeps a failed save in the queue across a reload, and tries it again", async ({ page }) => {
  let failing = true;
  await page.route("**/w/rest.php/v1/page/**/html", (route) => (failing
    ? route.fulfill({ status: 503, contentType: "text/html", body: "busy" })
    : route.fulfill({ contentType: "text/html", body: '<section data-mw-section-id="0"><p>A paragraph long enough to be worth listening to.</p></section>' })));
  await page.goto("/?view=library");
  await page.locator("#save-query").fill("https://en.wikipedia.org/wiki/Test_Work");
  await page.locator("#save-query").press("Enter");
  await expect(page.locator("#save-queue-list")).toContainText("Wikipedia didn’t respond");
  browserErrors.get(page).length = 0; // the 503 above
  failing = false;
  await page.reload();
  await page.getByRole("button", { name: "Try saving Test Work again" }).click();
  await expect(page.locator("#saved-list .saved-row")).toHaveCount(1);
  await expect(page.locator("#save-queue")).toBeHidden();
});

test("the sleep timer counts down, and can stop at the end of a section", async ({ page }) => {
  await mockSpeech(page);
  await page.goto("/?lang=en&title=Test%20Work");
  const player = page.locator("#player");

  await page.getByRole("button", { name: "Sleep timer" }).click();
  await page.getByRole("button", { name: "15 min" }).click();
  await expect(page.locator("#sleep-button")).toHaveAttribute("aria-label", "Sleep timer, 15 min left");
  await page.locator("#sleep-button").click();
  await expect(page.locator("#sleep-status")).toContainText("counted while you listen");
  await page.getByRole("button", { name: "5 more minutes" }).click();
  await expect(page.locator("#sleep-label")).toHaveText("20 min");
  await page.getByRole("button", { name: "End of section" }).click();

  await page.locator("#play-button").click();
  await expect(player).toHaveAttribute("data-state", "playing");
  // The title, then the opening paragraph; the next section must not start.
  await speaking(page);
  await page.evaluate(() => window.finishUtterance());
  await expect(player).toHaveAttribute("data-state", "playing");
  await page.evaluate(() => window.finishUtterance());
  await expect(player).toHaveAttribute("data-state", "paused");
  await expect(page.locator("#sleep-label")).toBeHidden();
  await expect(page.locator("#now-section")).toContainText("Background");
  await page.locator("#play-button").click();
  await expect(player).toHaveAttribute("data-state", "playing");
});

test("Space presses the focused button instead of toggling playback", async ({ page }) => {
  await mockSpeech(page);
  await page.goto("/?lang=en&title=Test%20Work");
  await expect(page.locator("#player")).toBeVisible();
  await page.locator("#sleep-button").focus();
  await page.keyboard.press("Space");
  await expect(page.locator("#sleep-sheet")).toBeVisible();
  await expect(page.locator("#player")).toHaveAttribute("data-state", "idle");
});

test("fills the Articles tab with today’s reading", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Articles" }).click();
  await expect(page.locator("#catalog-title")).toHaveText("Today on Wikipedia");
  await expect(page.locator(".book-card h3")).toHaveText(["Featured Work", "Popular Work"]);
});

// Wikisource's page API: a front page whose contents are out of order in the
// markup (a plate comes first), and chapters that repeat their own headings.
async function mockWikisource(page) {
  const header = '<div class="ws-header wst-header ws-noexport"><a href="./Emma_(1816)/Chapter_2">Next</a></div>';
  const chapter = (number, name, text) => `<html><head><title>Emma (1816)/Chapter ${number}</title></head><body>${header}
    <p>CHAPTER ${number}.</p><p>${name}.</p><p><span class="pagenum ws-noexport">[12]</span>${text}<sup class="reference">[1]</sup></p>
    <table><tr><td>A table</td></tr></table><ol class="references"><li>A footnote.</li></ol></body></html>`;
  const pages = {
    "Emma_(1816)": `<html><head><title>Emma (1816)</title></head><body>${header}<p><a href="./Emma_(1816)/Chapter_2#9">Page 9</a></p>
      <table><tr><td><a href="./Emma_(1816)/Chapter_1">I.</a></td><td>A Handsome Girl</td><td>1</td></tr>
      <tr><td><a href="./Emma_(1816)/Chapter_2">II.</a></td><td>Mr. Weston</td><td>8</td></tr></table></body></html>`,
    "Emma_(1816)/Chapter_1": chapter(1, "A Handsome Girl", "Emma Woodhouse, handsome, clever, and rich, with a comfortable home."),
    "Emma_(1816)/Chapter_2": chapter(2, "Mr. Weston", "Mr. Weston was a native of Highbury,<br>and born of a respectable family."),
    Emma: '<html><head><title>Emma</title><link rel="mw:PageProp/Category" href="./Category:Versions_pages"/></head><body><p>Versions of Emma include:</p></body></html>',
  };
  const requests = [];
  await page.route(/^https:\/\/en\.wikisource\.org\/w\/rest\.php\/v1\/page\/[^/]+\/html$/, async (route) => {
    const name = decodeURIComponent(new URL(route.request().url()).pathname.split("/").at(-2));
    requests.push(name);
    // The first answer for chapter 2 is Wikimedia's "slow down".
    const busy = name.endsWith("Chapter_2") && requests.filter((entry) => entry === name).length === 1;
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Expose-Headers": "Retry-After" };
    if (busy) await route.fulfill({ status: 503, headers: { ...headers, "Retry-After": "1" }, body: "" });
    else await route.fulfill({ status: pages[name] ? 200 : 404, headers, contentType: "text/html", body: pages[name] || "" });
  });
  await page.route("https://en.wikisource.org/w/api.php**", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ query: { pages: {
      1: { index: 1, title: "Emma (1816)", description: "novel by Jane Austen" },
      2: { index: 2, title: "Emma", categories: [{ title: "Category:Versions pages" }] },
    } } }),
  }));
  return requests;
}

test("reads a Wikisource book chapter by chapter, in order", async ({ page }) => {
  const requests = await mockWikisource(page);
  const proxied = [];
  page.on("request", (request) => { if (new URL(request.url()).pathname === "/library") proxied.push(request.url()); });
  await page.goto("/");
  await page.getByRole("button", { name: "Wikisource" }).click();
  await expect(page.locator(".book-item")).toHaveCount(1);
  await page.getByRole("button", { name: "Open Emma by Jane Austen" }).click();
  await expect(page.locator("#article-kicker")).toHaveText("Wikisource · listening edition");
  await expect(page).toHaveURL(/source=wikisource&book=Emma/);
  await expect(page.locator("#article-copy > h2")).toHaveText(["A Handsome Girl", "Mr. Weston"]);
  // Not the printed headings, page numbers, tables or footnotes.
  await expect(page.locator("#article-copy > p")).toHaveText([
    "Emma Woodhouse, handsome, clever, and rich, with a comfortable home.",
    /^Mr\. Weston was a native of Highbury,\s*and born of a respectable family\.$/,
  ]);
  expect(requests.filter((name) => name.endsWith("Chapter_2"))).toHaveLength(2);
  expect(proxied).toEqual([]);
  // The refusal the test asked for is logged by the browser.
  browserErrors.get(page).length = 0;
});

test("explains a Wikisource link that only lists editions", async ({ page }) => {
  await mockWikisource(page);
  await page.goto("/?source=wikisource&book=Emma");
  await expect(page.locator("#toast")).toContainText("lists several editions");
});

test("opens two EPUBs in one visit", async ({ page }) => {
  // Safari can refuse to start the same worker script again (epub-client.js).
  await page.goto("/");
  for (const name of ["first.epub", "second.epub"]) {
    await page.locator("#document-input").setInputFiles({ name, mimeType: "application/epub+zip", buffer: standardEpubFixture() });
    await expect(page.locator("#article-copy")).toBeVisible();
    await expect(page.locator("#article-kicker")).toContainText("My EPUB");
    await page.goBack();
    await expect(page.locator("#article-copy")).toBeHidden();
  }
});
