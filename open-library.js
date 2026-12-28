// Two more book sources, loaded when they are first used:
// - Wikisource: volunteer-proofread editions, downloaded as one EPUB from
//   Wikisource's own exporter.
// - OpenStax: peer-reviewed textbooks, read section by section from OpenStax's
//   public archive, without exercises, tables or figures.
import { parseEpubInWorker } from "./epub-client.js";
import { fetchWithTimeout, isAbortError } from "./fetch-utils.js";
import { libraryProxyPath } from "./open-library-policy.js";

const WIKISOURCE_ORIGIN = "https://en.wikisource.org";
const OPENSTAX_ORIGIN = "https://openstax.org";
const PAGE_SIZE = 24;
const SECTION_REQUESTS = 6;
const MAX_VOLUMES = 16;
const WIKISOURCE_NOTE = "A volunteer-proofread edition from Wikisource.";

// Validated = proofread twice against the scanned pages. Subpages (single
// chapters) don't carry these categories, so only whole works come back.
const WIKISOURCE_TOPICS = {
  "": 'incategory:"Novels" incategory:"Validated texts"',
  fiction: 'incategory:"Novels" incategory:"Validated texts"',
  adventure: 'incategory:"Adventure novels"',
  mystery: 'incategory:"Mystery novels|Detective novels"',
  "short-stories": 'incategory:"Collections of short stories"',
  philosophy: 'incategory:"Philosophy"',
  poetry: 'incategory:"Collections of poetry"',
};
// Lists of editions and authors rather than something to read.
const NOT_A_WORK = ["Versions pages", "Translations pages", "Disambiguation pages", "Author pages"].map((name) => `Category:${name}`);

// Subjects that work read aloud. Maths and computing are mostly notation.
const OPENSTAX_SUBJECTS = ["Humanities", "Social Sciences", "Business", "Science", "Nursing", "College Success"];

const plain = (value) => String(value || "").replace(/\s+/g, " ").trim();
const htmlText = (value) => plain(new DOMParser().parseFromString(String(value || ""), "text/html").body.textContent);

function wait(milliseconds, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, milliseconds);
    signal?.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
  });
}

// ── Wikisource ──────────────────────────────────────────────────────────────

// Search results carry no author, but most descriptions name one:
// "1883 novel by the Scottish author Robert Louis Stevenson".
export function authorFromDescription(description) {
  const name = plain(description).match(/\b(?:by|of work by)\s+(?:the\s+)?(?:[\w-]+\s+){0,3}?((?:[A-Z][\p{L}.’'-]*\s+)(?:(?:de|von|van|la|le|du|of)\s+)*(?:[A-Z][\p{L}.’'-]*\s*)+)/u)?.[1];
  return name ? plain(name).replace(/[’']s$/, "").replace(/[,;]$/, "") : "";
}

// Otherwise the work's front page links to its author, if it has just one.
function authorFromLinks(links = []) {
  return links.length === 1 ? plain(links[0].title.replace(/^Author:/, "").replace(/\s+\([^()]*\)$/, "")) : "";
}

export function wikisourceItem(page) {
  const title = plain(page.title);
  const path = title.replaceAll(" ", "_");
  return {
    id: `wikisource:${path}`,
    source: "wikisource",
    sourceLabel: "Wikisource",
    // "Treasure Island (1883)" names an edition; the reader only needs the work.
    title: title.replace(/\s+\([^()]*\)$/, "") || title,
    author: authorFromDescription(page.description) || authorFromLinks(page.links) || "Wikisource edition",
    description: page.description ? `${page.description[0].toUpperCase()}${page.description.slice(1)}. ${WIKISOURCE_NOTE}` : WIKISOURCE_NOTE,
    image: page.thumbnail?.source || "",
    sourceUrl: `${WIKISOURCE_ORIGIN}/wiki/${encodeURIComponent(path)}`,
    downloadUrl: "",
    categories: [],
    language: "en",
  };
}

async function wikisourcePage({ query, topic, page, signal }) {
  const url = new URL("/w/api.php", WIKISOURCE_ORIGIN);
  const search = query ? `${query} -incategory:"Subpages"` : WIKISOURCE_TOPICS[topic] || WIKISOURCE_TOPICS[""];
  Object.entries({
    action: "query",
    format: "json",
    origin: "*",
    generator: "search",
    gsrsearch: search,
    gsrlimit: PAGE_SIZE,
    gsroffset: (page - 1) * PAGE_SIZE,
    // The works other pages link to most come first when browsing.
    gsrsort: query ? "relevance" : "incoming_links_desc",
    prop: "pageimages|description|categories|links",
    piprop: "thumbnail",
    pithumbsize: 500,
    pilimit: PAGE_SIZE,
    cllimit: "max",
    clcategories: NOT_A_WORK.join("|"),
    // The Author: namespace.
    plnamespace: 102,
    pllimit: "max",
  }).forEach(([name, value]) => url.searchParams.set(name, String(value)));

  for (let attempt = 0; ; attempt += 1) {
    const response = await fetchWithTimeout(url, { signal }, 15_000);
    const payload = response.ok ? await response.json() : { error: { code: String(response.status) } };
    if (!payload.error) {
      const pages = Object.values(payload.query?.pages || {}).sort((left, right) => left.index - right.index);
      return {
        // Chapters and encyclopaedia entries live on subpages ("Work/Chapter 1").
        items: pages.filter((entry) => !entry.categories?.length && !entry.title.includes("/")).map(wikisourceItem),
        more: Boolean(payload.continue),
      };
    }
    // Wikimedia's search often answers "too busy"; a second try usually works.
    if (attempt >= 2) throw new Error("Wikisource’s search is busy. Try again in a moment.");
    await wait(900 * (attempt + 1), signal);
  }
}

// The exporter's spine follows the links on the work's front page, so a plate
// captioned "Page 121" can bring chapter 25 in first, under the title "121".
export function arrangeWikisourceSpine(items) {
  const content = items.filter((item) => !/(?:^|\/)(?:title|about|nav)\.xhtml$/.test(item.path));
  // With chapters of its own, a work's front page is only its contents list.
  const chapters = content.length > 2 ? content.filter((item) => !/(?:^|\/)c0_/.test(item.path)) : content;
  const numbered = chapters.map((item) => ({ item, number: Number(item.path.match(/_(\d+)\.xhtml$/)?.[1]) || 0 }));
  const strays = numbered.filter(({ item, number }) => number && /^\d+$/.test(item.title || ""));
  const ordered = numbered.filter((entry) => !strays.includes(entry));
  for (const stray of strays) {
    const next = ordered.findIndex((entry) => entry.number > stray.number);
    ordered.splice(next < 0 ? ordered.length : next, 0, { ...stray, item: { ...stray.item, title: `Chapter ${stray.number}` } });
  }
  return ordered.map((entry) => entry.item);
}

// Scanned chapters open by repeating their own heading ("CHAPTER I. My Early
// Home."), which the section title has just said.
export function trimRepeatedHeadings(blocks) {
  const key = (value) => plain(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  let title = "";
  let atStart = false;
  return blocks.filter((block) => {
    if (block.type === "h2") {
      title = key(block.text);
      atStart = true;
      return true;
    }
    if (!atStart) return true;
    const text = key(block.text);
    if (text && (text === title || `${title} `.endsWith(` ${text} `) || /^(?:chapter|book|part) [\divxlc]+$/.test(text))) return false;
    atStart = false;
    return true;
  });
}

// The volumes of a work whose chapters sit one level down ("Poems/Volume I/
// Life"). The exporter follows links only from the page it is given, so such a
// work arrives as bare title pages unless each volume is asked for by name.
export function nestedVolumes(subpages) {
  const inside = new Map();
  let direct = 0;
  for (const path of subpages) {
    const [volume, ...rest] = path.split("/");
    if (rest.length) inside.set(volume, (inside.get(volume) || 0) + 1);
    else direct += 1;
  }
  const nested = [...inside.values()].reduce((sum, count) => sum + count, 0);
  if (nested <= direct) return [];
  return [...inside.keys()].sort((left, right) => volumeNumber(left) - volumeNumber(right) || left.localeCompare(right, "en", { numeric: true }));
}

function volumeNumber(name) {
  const value = name.match(/\b(?:volume|vol\.?|book|part)\s+(\d+|[ivxlc]+)\b/i)?.[1];
  if (!value) return Infinity;
  if (/^\d+$/.test(value)) return Number(value);
  const digits = [...value.toLowerCase()].map((letter) => ({ i: 1, v: 5, x: 10, l: 50, c: 100 })[letter]);
  return digits.reduce((sum, digit, index) => sum + (digit < (digits[index + 1] || 0) ? -digit : digit), 0);
}

async function wikisourceSubpages(page, signal) {
  const url = new URL("/w/api.php", WIKISOURCE_ORIGIN);
  const prefix = `${page.replaceAll("_", " ")}/`;
  Object.entries({ action: "query", format: "json", origin: "*", list: "allpages", apprefix: prefix, apfilterredir: "nonredirects", aplimit: 500 })
    .forEach(([name, value]) => url.searchParams.set(name, String(value)));
  const response = await fetchWithTimeout(url, { signal }, 15_000);
  if (!response.ok) return [];
  return ((await response.json()).query?.allpages || []).map((entry) => entry.title.slice(prefix.length));
}

async function exportWikisource(page, item, onStatus, { signal, parse }) {
  const response = await fetchWithTimeout(libraryProxyPath({ source: "wikisource", page }), { signal }, 120_000);
  if (!response.ok) {
    throw new Error(response.status === 404
      ? "That book isn’t on Wikisource."
      : "Wikisource couldn’t prepare that book just now. Try again in a moment.");
  }
  const work = await parse(await response.arrayBuffer(), {
    key: item.id,
    title: item.title,
    author: item.author,
    description: item.description,
    image: item.image,
    language: "en",
    source: "wikisource",
    sourceLabel: "Wikisource",
    sourceUrl: item.sourceUrl,
    catalogItem: item,
    arrangeSpine: arrangeWikisourceSpine,
  }, { signal });
  return { ...work, blocks: trimRepeatedHeadings(work.blocks) };
}

// One work from several, with block and section ids that stay unique.
export function joinVolumes(volumes) {
  let section = 0;
  let sectionId = "";
  return volumes.flatMap((volume) => volume.blocks).map((block, index) => {
    if (block.type === "h2") {
      section += 1;
      sectionId = `chapter-${section}`;
      return { ...block, id: sectionId, sectionId };
    }
    return { ...block, id: `block-${index}`, sectionId };
  });
}

async function loadWikisourceWork(item, onStatus, { signal, parse = parseEpubInWorker }) {
  onStatus("Asking Wikisource for the whole book");
  const page = item.id.replace(/^wikisource:/, "");
  const volumes = nestedVolumes(await wikisourceSubpages(page, signal).catch((error) => {
    if (isAbortError(error)) throw error;
    return [];
  }));
  if (volumes.length > MAX_VOLUMES) throw new Error(`That work has ${volumes.length} parts, too many to open at once. Paste a link to one part instead.`);
  let work;
  if (volumes.length) {
    const parts = [];
    for (const [index, volume] of volumes.entries()) {
      onStatus(`Downloading ${volume} · ${index + 1} of ${volumes.length}`);
      parts.push(await exportWikisource(`${page}/${volume.replaceAll(" ", "_")}`, item, onStatus, { signal, parse }));
    }
    work = { ...parts[0], title: item.title, blocks: joinVolumes(parts) };
  } else {
    work = await exportWikisource(page, item, onStatus, { signal, parse });
  }
  return { ...work, title: work.title.replace(/\s+\([^()]*\)$/, "") || work.title, image: item.image || work.image };
}

// ── OpenStax ────────────────────────────────────────────────────────────────

let openstaxCatalog = null;

export function openstaxItem(book) {
  const slug = book.meta?.slug || "";
  const subjects = (book.book_subjects || []).map((subject) => subject.subject_name).filter(Boolean);
  const license = /NonCommercial/i.test(book.license_name || "") ? "CC BY-NC-SA" : "CC BY";
  return {
    id: `openstax:${slug}`,
    source: "openstax",
    sourceLabel: "OpenStax",
    title: plain(book.title),
    author: "OpenStax",
    description: `A free, peer-reviewed ${subjects[0] ? `${subjects[0].toLowerCase()} ` : ""}textbook from OpenStax (${license}).`,
    image: book.cover_url || "",
    sourceUrl: `${OPENSTAX_ORIGIN}/details/books/${slug}`,
    bookId: book.cnx_id,
    downloadUrl: "",
    categories: subjects,
    language: "en",
  };
}

function fetchOpenstaxCatalog() {
  if (openstaxCatalog) return openstaxCatalog;
  const url = new URL("/apps/cms/api/v2/pages/", OPENSTAX_ORIGIN);
  Object.entries({
    type: "books.Book",
    fields: "title,cnx_id,cover_url,book_state,book_subjects,license_name",
    locale: "en",
    limit: 250,
  }).forEach(([name, value]) => url.searchParams.set(name, String(value)));
  const request = fetchWithTimeout(url, {}, 20_000).then(async (response) => {
    if (!response.ok) throw new Error("OpenStax did not respond.");
    const books = ((await response.json()).items || []).filter((book) => book.book_state === "live" && book.cnx_id);
    const rank = (item) => {
      const index = OPENSTAX_SUBJECTS.findIndex((subject) => item.categories.includes(subject));
      return index < 0 ? Infinity : index;
    };
    return books.map(openstaxItem)
      .filter((item) => rank(item) < Infinity)
      .sort((left, right) => rank(left) - rank(right) || left.title.localeCompare(right.title));
  });
  openstaxCatalog = request;
  // A failed request is forgotten, so the next visit tries again.
  request.catch(() => { openstaxCatalog = null; });
  return request;
}

// The sections to read, in order: prose only, not the key terms, review
// questions and answer keys collected at the end of each chapter.
export function openstaxSections(tree) {
  const sections = [];
  const visit = (node) => {
    for (const entry of node.contents || []) {
      if (entry.contents) visit(entry);
      else if (/^(?:preface|intro|numbered-section|unnumbered-section)$/.test(entry.toc_target_type || "")) {
        sections.push({ id: String(entry.id).split("@")[0], title: htmlText(entry.title) });
      }
    }
  };
  visit(tree || {});
  return sections;
}

export function openstaxBlocks(html) {
  const page = new DOMParser().parseFromString(html, "text/html");
  page.querySelectorAll([
    "script", "style", "sup[data-type='footnote-number']", "table", "figure", ".os-table", ".os-figure", "nav", "iframe",
    "[data-type='metadata']", "[data-type='abstract']", "[data-type='note']", "[data-type='exercise']", "[data-type='injected-exercise']",
    "[data-type='document-title']", "[data-type='footnote-refs']", "[role='doc-footnote']", ".learning-objectives", ".os-caption-container",
  ].join(",")).forEach((node) => node.remove());
  // MathML reads as a run of symbols: keep a short term, name the rest.
  page.querySelectorAll("math, [data-math]").forEach((node) => {
    const text = plain(node.textContent);
    node.replaceWith(text.length <= 8 ? text : "the equation shown in the book");
  });
  return [...page.body.querySelectorAll("h3, h4, p, li")]
    .filter((node) => !(node.localName === "li" && node.querySelector("p, li")))
    .map((node) => ({ type: /^h/.test(node.localName) ? "h3" : node.closest("li") ? "li" : "p", text: plain(node.textContent) }))
    .filter((block) => block.text.length >= (block.type === "h3" ? 2 : 12));
}

async function loadOpenstaxWork(item, onStatus, { signal }) {
  onStatus("Finding the current edition");
  const releaseResponse = await fetchWithTimeout(libraryProxyPath({ source: "openstax" }), { signal }, 30_000);
  if (!releaseResponse.ok) throw new Error("OpenStax did not respond. Try again in a moment.");
  const release = await releaseResponse.json();
  const version = release.books?.[item.bookId]?.defaultVersion;
  if (!version || !/^\/apps\/archive\/[\w.-]+$/.test(release.archiveUrl || "")) throw new Error("OpenStax no longer publishes that edition.");
  const base = `${OPENSTAX_ORIGIN}${release.archiveUrl}/contents/${item.bookId}@${version}`;
  const readJson = async (url) => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        const response = await fetchWithTimeout(url, { signal }, 30_000);
        if (!response.ok) throw new Error("Part of this book could not be downloaded from OpenStax. Try again in a moment.");
        return await response.json();
      } catch (error) {
        if (isAbortError(error) || signal?.aborted || attempt) throw error;
        await wait(600, signal);
      }
    }
  };
  const sections = openstaxSections((await readJson(`${base}.json`)).tree);
  if (!sections.length) throw new Error("That OpenStax book has no readable sections.");

  const pages = new Array(sections.length);
  let next = 0;
  let finished = 0;
  const readNext = async () => {
    while (next < sections.length) {
      const index = next;
      next += 1;
      pages[index] = openstaxBlocks((await readJson(`${base}:${sections[index].id}.json`)).content);
      finished += 1;
      onStatus(`Reading section ${finished} of ${sections.length}`);
    }
  };
  await Promise.all(Array.from({ length: SECTION_REQUESTS }, readNext));

  const blocks = [];
  sections.forEach(({ title }, index) => {
    if (!pages[index].some((block) => block.type !== "h3")) return;
    const sectionId = `chapter-${index + 1}`;
    blocks.push({ id: sectionId, type: "h2", text: title, section: title, sectionId });
    pages[index].forEach((block) => blocks.push({ id: `block-${blocks.length}`, ...block, section: title, sectionId }));
  });
  return {
    key: item.id,
    kind: "book",
    lang: "en",
    title: item.title,
    author: item.author,
    description: item.description,
    image: item.image,
    source: "openstax",
    sourceLabel: "OpenStax",
    sourceUrl: item.sourceUrl,
    catalogItem: item,
    blocks,
  };
}

// ── Hooks for main.js ───────────────────────────────────────────────────────

// One page of a source as a catalogue grid.
export async function libraryView(source, { query = "", topic = "", page = 1, signal, score } = {}) {
  if (source === "openstax") {
    const catalog = await fetchOpenstaxCatalog();
    const items = query
      ? catalog.map((item) => ({ item, score: score(item, query) })).filter((entry) => entry.score > 0)
        .sort((left, right) => right.score - left.score).map((entry) => entry.item)
      : catalog;
    return {
      items,
      more: false,
      title: query ? `Textbooks for “${query}”` : "Textbooks from OpenStax",
      status: items.length
        ? `${items.length} ${items.length === 1 ? "textbook" : "textbooks"} from OpenStax · exercises, tables and figures are left out`
        : `No OpenStax textbook matches “${query}”.`,
    };
  }
  const { items, more } = await wikisourcePage({ query, topic, page, signal });
  return {
    items,
    more,
    title: query ? `Wikisource: “${query}”` : "Proofread by Wikisource",
    status: items.length || page > 1 ? "Books from Wikisource, checked by volunteers against the scanned pages" : `Nothing on Wikisource matches “${query}”.`,
  };
}

// Books worth mixing into an "All" search. Either source may fail quietly.
export async function searchOpenLibraries(query, { signal, score } = {}) {
  const [textbooks, texts] = await Promise.all([
    fetchOpenstaxCatalog().then((items) => items.filter((item) => score(item, query) >= 90).slice(0, 6), () => []),
    wikisourcePage({ query, page: 1, signal }).then(({ items }) => items.filter((item) => score(item, query) >= 90).slice(0, 8), () => []),
  ]);
  return [...texts, ...textbooks];
}

// The book behind a shared ?source=…&book=… link.
export async function findOpenLibraryBook(source, book) {
  if (source === "openstax") return (await fetchOpenstaxCatalog()).find((item) => item.id === `openstax:${book}`) || null;
  return wikisourceItem({ title: book.replaceAll("_", " ") });
}

export function loadOpenLibraryWork(item, onStatus = () => {}, options = {}) {
  return item.source === "openstax" ? loadOpenstaxWork(item, onStatus, options) : loadWikisourceWork(item, onStatus, options);
}
