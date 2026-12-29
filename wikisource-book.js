// Reads a whole Wikisource book from Wikimedia's own page API, straight from
// the listener's browser: the front page gives the contents, then each chapter
// is one page. (Wikisource's EPUB exporter turns away requests from servers,
// so it can't be used through a proxy.)
import { fetchWithTimeout } from "./fetch-utils.js";
import { elementTextWithLineBreaks } from "./library.js";
import { countWords } from "./narration-text.js";

const WIKISOURCE_ORIGIN = "https://en.wikisource.org";
// Wikimedia asks for three requests at once at most, and allows a browser 200
// a minute. The rest of that allowance is left for Hear's other requests.
// https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits
const REQUESTS_AT_ONCE = 3;
const REQUESTS_PER_MINUTE = 160;
const MAX_PAGES = 700;
const MAX_DEPTH = 4;
const BUSY = "Wikisource is busy just now. Try again in a minute.";

const plain = (value) => String(value || "").replace(/\u00ad/g, "").replace(/\s+/g, " ").trim();
const spaced = (value) => String(value || "").replaceAll("_", " ");
const lastPart = (page) => spaced(page).split("/").at(-1);

function pause(milliseconds, signal) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal?.removeEventListener("abort", abort); resolve(); }, milliseconds);
    signal?.addEventListener("abort", abort, { once: true });
  });
}

// ── Pacing, shared by every book being fetched ──────────────────────────────

export function createPacer({ atOnce = REQUESTS_AT_ONCE, perMinute = REQUESTS_PER_MINUTE, now = Date.now, sleep = pause } = {}) {
  const started = [];
  const waiting = [];
  let running = 0;
  let resumeAt = 0;

  const release = () => {
    running -= 1;
    waiting.shift()?.();
  };

  return {
    // Everyone waits, not only the request that was turned away.
    holdFor(milliseconds) { resumeAt = Math.max(resumeAt, now() + milliseconds); },
    async run(task, { signal, onWait = () => {} } = {}) {
      while (running >= atOnce) await new Promise((resolve) => waiting.push(resolve));
      running += 1;
      try {
        for (;;) {
          signal?.throwIfAborted();
          while (started.length && started[0] <= now() - 60_000) started.shift();
          const allowance = started.length < perMinute ? 0 : started[0] + 60_000 - now();
          const delay = Math.max(allowance, resumeAt - now());
          if (delay <= 0) break;
          onWait(delay);
          await sleep(delay, signal);
        }
        started.push(now());
        return await task();
      } finally {
        release();
      }
    },
  };
}

const pacer = createPacer();

async function fetchPage(page, { signal, onWait }) {
  const url = `${WIKISOURCE_ORIGIN}/w/rest.php/v1/page/${encodeURIComponent(page.replaceAll(" ", "_"))}/html`;
  for (let attempt = 0; ; attempt += 1) {
    let response;
    let failure;
    try {
      response = await pacer.run(async () => {
        const answer = await fetchWithTimeout(url, { signal }, 30_000);
        return { status: answer.status, retryAfter: Number(answer.headers.get("retry-after")), html: answer.ok ? await answer.text() : "" };
      }, { signal, onWait });
    } catch (error) {
      if (signal?.aborted) throw error;
      failure = error;
    }
    if (response?.status === 200) return new DOMParser().parseFromString(response.html, "text/html");
    if (response?.status === 404) return null;
    if (attempt >= 2) throw failure || new Error(BUSY);
    if (response?.status === 429 || response?.status === 503) pacer.holdFor(Math.min(response.retryAfter || 10, 90) * 1000);
    else await pause(800 * (attempt + 1), signal);
  }
}

// ── Contents ────────────────────────────────────────────────────────────────

const NUMERAL = "(?:\\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)";
const DIVISION = "(?:chapter|chap|book|part|volume|vol|canto|letter|act|scene|section|page|p)";
// "XIV.", "Two", "Chapter 3", "Page 121": where something is, not what it's called.
const ONLY_A_NUMBER = new RegExp(`^\\W*(?:${DIVISION}\\W+)?${NUMERAL}\\W*$`, "i");
const PLATE = /^\W*(?:(?:page|p)\W+)?\d+\W*$/i;
const NOT_READING = /^(?:(?:table of )?contents|index(?: (?:of|to) .+)?|advertisements?|(?:foot|end)?notes?|errata|title ?page|half ?title|cover|copyright|colophon|(?:list of )?(?:illustrations|plates|figures)|transcriber.*|bibliography|references)$/i;

export function chapterTitle({ text = "", row = "" }, page) {
  const name = plain(text);
  if (name && !ONLY_A_NUMBER.test(name)) return name.replace(/\s*[.:,;]$/, "");
  // "XIV." links the numeral only; the name is beside it in the same row.
  const beside = plain(row);
  if (name && beside.toLowerCase().startsWith(name.toLowerCase())) {
    const rest = beside.slice(name.length).replace(/^[\s.:—–-]+/, "").replace(/[\s.…·]+(?:\d+|[ivxlc]+)$/i, "").replace(/\s*[.:,;]$/, "");
    if (/\p{L}{2}/u.test(rest) && !ONLY_A_NUMBER.test(rest)) return rest;
  }
  return lastPart(page);
}

// The pages under `titles` that a page links to, in reading order. A plate
// captioned "Page 121" links into the middle of a chapter from the front of
// the book, so a plain link to the same chapter decides its place instead.
export function contentsFromLinks(links, titles) {
  const prefixes = titles.map((title) => `${spaced(title)}/`);
  const entries = new Map();
  for (const { href = "", text = "", row = "" } of links) {
    if (!href.startsWith("./")) continue;
    const [path, anchor = ""] = href.slice(2).split("#");
    let page;
    try { page = spaced(decodeURIComponent(path.split("?")[0])); } catch { continue; }
    if (!prefixes.some((prefix) => page.startsWith(prefix) && page.length > prefix.length)) continue;
    if (NOT_READING.test(lastPart(page))) continue;
    const plate = Boolean(anchor) && PLATE.test(plain(text));
    const rank = plate ? 0 : anchor ? 1 : 2;
    if (entries.has(page) && entries.get(page).rank >= rank) continue;
    // Re-adding moves it to where the plain link is.
    entries.delete(page);
    entries.set(page, { page, title: chapterTitle(plate ? {} : { text, row }, page), rank });
  }
  return [...entries.values()].map(({ page, title }) => ({ page, title }));
}

const ROMAN = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };

function partNumber(name) {
  const value = name.match(/(?:^|\s)(\d+|[ivxlcdm]+)\.?$/i)?.[1];
  if (!value) return Infinity;
  if (/^\d+$/.test(value)) return Number(value);
  const digits = [...value.toLowerCase()].map((letter) => ROMAN[letter]);
  return digits.reduce((sum, digit, index) => sum + (digit < (digits[index + 1] || 0) ? -digit : digit), 0);
}

// For a front page that links to none of its chapters: by number, then name.
export function contentsFromTitles(pages, title) {
  const prefix = `${spaced(title)}/`;
  return pages
    .filter((page) => page.startsWith(prefix) && !page.slice(prefix.length).includes("/") && !NOT_READING.test(lastPart(page)))
    .sort((left, right) => (partNumber(left) === partNumber(right) ? 0 : partNumber(left) - partNumber(right)) || left.localeCompare(right, "en", { numeric: true }))
    .map((page) => ({ page, title: lastPart(page) }));
}

async function listSubpages(title, signal) {
  const url = new URL("/w/api.php", WIKISOURCE_ORIGIN);
  Object.entries({ action: "query", format: "json", origin: "*", list: "allpages", apprefix: `${spaced(title)}/`, apfilterredir: "nonredirects", aplimit: 500 })
    .forEach(([name, value]) => url.searchParams.set(name, String(value)));
  const response = await pacer.run(() => fetchWithTimeout(url, { signal }, 15_000), { signal });
  if (!response.ok) return [];
  return ((await response.json()).query?.allpages || []).map((entry) => entry.title);
}

// ── Pages to text ───────────────────────────────────────────────────────────

const HEADER = ".ws-header, .wst-header, .ws-footer, .wst-footer";
const NOT_READ = [
  HEADER, "script", "style", "link", "meta", "sup", "table", "figure", "nav", "audio", "video", "math",
  ".ws-noexport", ".noprint", ".pagenum", ".ws-pagenum", ".similar", ".licenseContainer", ".reference", ".references", ".mw-references-wrap",
  "[typeof~='mw:Extension/ref']", "[typeof~='mw:Extension/references']", "[style*='display:none']", "[style*='display: none']", "[hidden]",
].join(",");
const TEXT = "h1, h2, h3, h4, h5, h6, p, li, dd, dt, blockquote, div";

// Lists of editions, translations or namesakes rather than something to read.
const LISTS = /^\.\/Category:(?:Versions|Translations|Disambiguation)[ _]pages$/;

// A contents row's cells, which have no space between them in the markup.
function rowText(link) {
  const row = link.closest("tr, li");
  return row?.localName === "tr" ? [...row.children].map((cell) => plain(cell.textContent)).join(" ") : row?.textContent || "";
}

function readPage(document, requested) {
  const title = plain(document.title) || spaced(requested);
  const listing = [...document.querySelectorAll("link[rel~='mw:PageProp/Category']")].some((link) => LISTS.test(link.getAttribute("href") || ""));
  const links = [...document.querySelectorAll("a[href]")]
    .filter((link) => !link.closest(HEADER) && !link.classList.contains("new"))
    .map((link) => ({ href: link.getAttribute("href"), text: link.textContent, row: rowText(link) }));
  const children = contentsFromLinks(links, [...new Set([title, spaced(requested)])]);

  document.querySelectorAll(NOT_READ).forEach((node) => node.remove());
  const blocks = [];
  for (const element of document.body.querySelectorAll(TEXT)) {
    if (element.querySelector(TEXT)) continue;
    const text = elementTextWithLineBreaks(element);
    // Ornaments and rules between scenes have no letters.
    if (!/[\p{L}\p{N}]/u.test(text)) continue;
    const tag = element.localName;
    blocks.push({ type: /^h\d$/.test(tag) ? "h3" : tag === "li" ? "li" : "p", text });
  }
  return { title, listing, children, blocks };
}

const key = (value) => plain(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const PRINTED_NUMBER = new RegExp(`^(?:${DIVISION} )?${NUMERAL}(?: |$)`, "i");

// Scanned chapters open by repeating their own heading ("Treasure Island.",
// "PART I.", "CHAPTER I. My Early Home."), which the title has just said.
export function trimRepeatedHeadings(blocks, title, bookTitle = "", { wholeWork = false } = {}) {
  const names = [title, bookTitle].map(key).filter(Boolean);
  const isHeading = (text) => {
    if (!text || names.includes(text)) return true;
    if (ONLY_A_NUMBER.test(text)) return true;
    const rest = text.replace(PRINTED_NUMBER, "").trim();
    return rest !== text && names.includes(rest);
  };
  // The heading can have other short lines above it: the part's name, or a
  // whole title page when the work is a single page.
  const longest = wholeWork ? 200 : 90;
  let linesAbove = wholeWork ? 12 : 3;
  let start = 0;
  for (let index = 0; index < blocks.length && blocks[index].text.length < longest; index += 1) {
    const text = key(blocks[index].text);
    if (isHeading(text)) {
      start = index + 1;
      // After the chapter's own title comes its text.
      if (!wholeWork && text.endsWith(names[0])) linesAbove = 0;
    } else if (index - start >= linesAbove) break;
  }
  // A page that is nothing but its heading keeps it.
  return start < blocks.length ? blocks.slice(start) : blocks;
}

// ── The whole book ──────────────────────────────────────────────────────────

const words = (blocks) => blocks.reduce((sum, block) => sum + countWords(block.text), 0);

// Sections in reading order from the pages fetched. A page with pages of its
// own is usually just their contents list, unless it has real text and only a
// note or two beneath it.
export function arrangeSections(root, pages) {
  const sections = [];
  const seen = new Set();
  const visit = (page, title, inside) => {
    const entry = pages.get(page);
    if (!entry || seen.has(entry.title)) return;
    seen.add(entry.title);
    const children = entry.children.filter((child) => pages.has(child.page));
    const enough = page === root ? 300 : 100;
    const readable = entry.blocks.length && (!children.length || (children.length <= 2 && words(entry.blocks) >= enough));
    // "Chapter 1" says little when every volume has one.
    const name = inside && ONLY_A_NUMBER.test(title) ? `${inside} · ${title}` : title;
    if (readable) sections.push({ title: name, blocks: entry.blocks });
    children.forEach((child) => visit(child.page, child.title, page === root ? "" : name));
  };
  // Direct children of the front page need no prefix; deeper ones name their volume.
  visit(root, pages.get(root)?.title.replace(/\s+\([^()]*\)$/, "") || spaced(root), "");
  return sections;
}

async function fetchPages(root, onStatus, signal) {
  const pages = new Map();
  let total = 1;
  let finished = 0;
  let patience = "";
  const report = () => { if (finished) onStatus(`Reading page ${Math.min(finished + 1, total)} of ${total}${patience}`); };
  const read = async (page) => {
    const document = await fetchPage(page, {
      signal,
      onWait: () => { patience = " · Wikisource limits how fast pages load"; report(); },
    });
    finished += 1;
    if (document) pages.set(page, readPage(document, page));
    report();
  };

  await read(root);
  const front = pages.get(root);
  if (!front) throw new Error("That book isn’t on Wikisource.");
  if (front.listing) throw new Error("That page lists several editions. Open one of them at Wikisource and paste its link.");
  if (!front.children.length && words(front.blocks) < 300) {
    front.children = contentsFromTitles(await listSubpages(front.title, signal), front.title);
  }

  let level = [root];
  for (let depth = 1; depth <= MAX_DEPTH && level.length; depth += 1) {
    const linked = level.flatMap((page) => pages.get(page)?.children || []).map((child) => child.page);
    level = [...new Set(linked)].filter((page) => !pages.has(page));
    total += level.length;
    if (total > MAX_PAGES) throw new Error(`That work has over ${MAX_PAGES} pages, too many to open at once. Paste a link to one volume instead.`);
    await Promise.all(level.map(read));
  }
  return pages;
}

export async function loadWikisourceBook(item, onStatus = () => {}, { signal } = {}) {
  onStatus("Finding the contents at Wikisource");
  const root = spaced(item.id.replace(/^wikisource:/, ""));
  // One failed page ends the book, so the rest needn't be asked for.
  const stop = new AbortController();
  const abort = () => stop.abort(signal.reason);
  if (signal?.aborted) abort();
  signal?.addEventListener("abort", abort, { once: true });
  let pages;
  try {
    pages = await fetchPages(root, onStatus, stop.signal);
  } catch (error) {
    stop.abort(error);
    throw error;
  } finally {
    signal?.removeEventListener("abort", abort);
  }

  const bookTitle = item.title || pages.get(root).title;
  const blocks = [];
  const sections = arrangeSections(root, pages);
  sections.forEach(({ title, blocks: text }, index) => {
    const sectionId = `chapter-${index + 1}`;
    blocks.push({ id: sectionId, type: "h2", text: title, section: title, sectionId });
    trimRepeatedHeadings(text, title.split(" · ").at(-1), bookTitle, { wholeWork: sections.length === 1 })
      .forEach((block) => blocks.push({ id: `block-${blocks.length}`, ...block, section: title, sectionId }));
  });
  if (!blocks.length) throw new Error("That Wikisource page has no text to read.");
  return {
    key: item.id,
    kind: "book",
    lang: "en",
    title: bookTitle,
    author: item.author,
    description: item.description,
    image: item.image,
    source: "wikisource",
    sourceLabel: "Wikisource",
    sourceUrl: item.sourceUrl,
    catalogItem: item,
    blocks,
  };
}
