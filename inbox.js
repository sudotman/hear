// The share inbox: links, text and files sent to Hear from the system share
// sheet (Web Share Target, received by sw.js) or opened while offline. Items
// wait here, on this device only, until Hear can turn them into a work.
// Loaded lazily so it stays out of the initial bundle.
//
// iPhone and iPad have no Web Share Target, so the "Send to Hear" Apple
// Shortcut (public/send-to-hear.shortcut) pulls the article out of the page
// with Safari Reader, on the phone, and hands it over in the URL fragment
// (never sent to a server). `#hear=`: base64 of a zip holding one JSON file
// { title, url, html, text }, or that JSON as plain or URL-encoded text.
// `#url=…&title=…&html=…` (URL-encoded) is the hand-built shortcut from the
// setup sheet. The Paste button reads the same formats, or a link or text.

import { unzipSync } from "fflate";

// Shared with public/sw.js: database `hear-inbox`, store `items`, keyPath `id`.
const INBOX_DB = "hear-inbox";
const INBOX_STORE = "items";
const URL_PATTERN = /https?:\/\/[^\s<>"']+/i;
const DOCUMENT_FILE = /\.(?:epub|pdf)$/i;
const DOCUMENT_TYPES = new Set(["application/epub+zip", "application/pdf"]);
const HTML_FILE = /\.(?:html?|xhtml|mhtml?|mht)$/i;
const HTML_TYPES = new Set(["text/html", "application/xhtml+xml", "multipart/related", "message/rfc822", "application/x-mimearchive"]);
// A shared passage needs this many words of its own to be read as text
// rather than as the link that came with it.
const MIN_PASSAGE_WORDS = 60;

function openInbox() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(INBOX_DB, 1);
    open.onupgradeneeded = () => {
      if (!open.result.objectStoreNames.contains(INBOX_STORE)) open.result.createObjectStore(INBOX_STORE, { keyPath: "id" });
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}

async function inboxTransaction(mode, run) {
  const database = await openInbox();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(INBOX_STORE, mode);
      const result = run(transaction.objectStore(INBOX_STORE));
      transaction.oncomplete = () => resolve(result?.result);
      transaction.onerror = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

export async function listInbox() {
  if (!("indexedDB" in globalThis)) return [];
  const items = await inboxTransaction("readonly", (store) => store.getAll());
  return (items || []).sort((left, right) => left.createdAt - right.createdAt);
}

export function putInboxItem(item) {
  return inboxTransaction("readwrite", (store) => store.put(item));
}

export function deleteInboxItem(id) {
  return inboxTransaction("readwrite", (store) => store.delete(id));
}

export function newInboxItem({ title = "", text = "", url = "", html = "", files = [] } = {}) {
  return {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: Date.now(),
    title: String(title).trim(),
    text: String(text).trim(),
    url: String(url).trim(),
    html: String(html || ""),
    files,
    status: "new",
  };
}

function decodeComponent(value) {
  try {
    return decodeURIComponent(value.replace(/\+/g, " "));
  } catch {
    return value;
  }
}

// `#url=…&title=…&html=…`. The HTML is URL-encoded and comes last; the title
// and link are split leniently, since a hand-built shortcut may not encode them.
function decodeShareFields(raw) {
  const value = String(raw || "").trim().replace(/^#/, "");
  if (!/^(?:url|title|html|text)=/.test(value)) return null;
  const result = { title: "", url: "", html: "", text: "" };
  let rest = value;
  for (const name of ["html", "text"]) {
    const marker = rest.indexOf(`&${name}=`);
    const start = rest.startsWith(`${name}=`) ? 0 : marker;
    if (start < 0) continue;
    result[name] = decodeComponent(rest.slice(start + name.length + (start === 0 ? 1 : 2)));
    rest = rest.slice(0, Math.max(0, start));
  }
  const title = rest.lastIndexOf("&title=");
  if (rest.startsWith("title=")) result.title = decodeComponent(rest.slice(6));
  else if (title >= 0) {
    result.title = decodeComponent(rest.slice(title + 7));
    rest = rest.slice(0, title);
  }
  if (rest.startsWith("url=")) result.url = decodeComponent(rest.slice(4));
  return result.title || result.url || result.html || result.text ? result : null;
}

// Reads a "Send to Hear" payload. Returns { title, url, html, text } or null.
export function decodeSharePayload(raw) {
  const fields = decodeShareFields(raw);
  if (fields) return fields;
  let value = String(raw || "").trim().replace(/^#?(?:hear|share)=/, "").replace(/^hear:/, "");
  if (!value) return null;
  if (/^%7B/i.test(value)) {
    try {
      value = decodeURIComponent(value);
    } catch {
      return null;
    }
  }
  let json = value;
  if (!value.startsWith("{")) {
    let bytes;
    try {
      bytes = Uint8Array.from(atob(value.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));
    } catch {
      return null;
    }
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
      const entries = Object.entries(unzipSync(bytes)).filter(([name, data]) => !name.startsWith("__MACOSX") && data.length);
      if (!entries.length) return null;
      bytes = entries[0][1];
    }
    json = new TextDecoder().decode(bytes);
  }
  try {
    const payload = JSON.parse(json);
    if (!payload || typeof payload !== "object") return null;
    const field = (name) => (typeof payload[name] === "string" ? payload[name] : "");
    const result = { title: field("title"), url: field("url"), html: field("html"), text: field("text") };
    return result.title || result.url || result.html || result.text ? result : null;
  } catch {
    return null;
  }
}

function countWords(text) {
  return (String(text).match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu) || []).length;
}

// What a share is: a document to import, a saved web page, a link to fetch,
// a passage to read as it is, or a topic to look up.
export function classifyShare(item) {
  const files = (item.files || []).filter(Boolean);
  const documentFile = files.find((file) => DOCUMENT_FILE.test(file.name || "") || DOCUMENT_TYPES.has(file.type));
  if (documentFile) return { kind: "document", file: documentFile, extraFiles: files.length - 1 };
  const pageFile = files.find((file) => HTML_FILE.test(file.name || "") || HTML_TYPES.has(file.type));
  if (pageFile) return { kind: "page", file: pageFile, extraFiles: files.length - 1 };
  const textFile = files.find((file) => /\.(?:txt|md)$/i.test(file.name || "") || /^text\/(?:plain|markdown)/.test(file.type || ""));
  if (textFile) return { kind: "text-file", file: textFile, extraFiles: files.length - 1 };
  if (files.length) return { kind: "unsupported", file: files[0] };
  if (item.html && item.html.length > 200) return { kind: "page-html", html: item.html, url: item.url || "" };

  const text = String(item.text || "").trim();
  const url = String(item.url || "").trim() || (text.match(URL_PATTERN)?.[0] || "").replace(/[).,;:!?]+$/, "");
  const passage = url ? text.replace(url, " ").trim() : text;
  if (countWords(passage) >= MIN_PASSAGE_WORDS) return { kind: "text", text: passage, url };
  if (url) return { kind: "link", url };
  const topic = passage || String(item.title || "").trim();
  if (topic) return { kind: "topic", topic: topic.slice(0, 200) };
  return { kind: "empty" };
}

function decodeQuotedPrintable(value) {
  const bytes = [];
  const source = value.replace(/=\r?\n/g, "");
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === "=" && /^[0-9A-F]{2}$/i.test(source.slice(index + 1, index + 3))) {
      bytes.push(Number.parseInt(source.slice(index + 1, index + 3), 16));
      index += 2;
    } else {
      const code = char.charCodeAt(0);
      if (code < 0x80) bytes.push(code);
      else bytes.push(...new TextEncoder().encode(char));
    }
  }
  return new Uint8Array(bytes);
}

function decodeBase64(value) {
  const binary = atob(value.replace(/\s+/g, ""));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

// Saved pages from Chrome (Android "Download page") are MHTML: a MIME
// multipart archive. Hear only needs its first HTML part and the address the
// page was saved from.
export function decodeMhtml(source) {
  const text = String(source);
  const location = text.match(/^Snapshot-Content-Location:\s*(\S+)/im)?.[1] || "";
  const boundary = text.match(/boundary="?([^";\r\n]+)"?/i)?.[1];
  if (!boundary) return { html: text, url: location };
  const parts = text.split(`--${boundary}`);
  for (const part of parts) {
    const split = part.search(/\r?\n\r?\n/);
    if (split < 0) continue;
    const headers = part.slice(0, split);
    if (!/content-type:\s*text\/html/i.test(headers)) continue;
    const body = part.slice(split).replace(/^\r?\n\r?\n/, "");
    const encoding = headers.match(/content-transfer-encoding:\s*([\w-]+)/i)?.[1]?.toLowerCase() || "";
    const charset = headers.match(/charset="?([\w-]+)"?/i)?.[1] || "utf-8";
    const bytes = encoding === "quoted-printable"
      ? decodeQuotedPrintable(body)
      : encoding === "base64" ? decodeBase64(body) : new TextEncoder().encode(body);
    let html;
    try {
      html = new TextDecoder(charset).decode(bytes);
    } catch {
      html = new TextDecoder().decode(bytes);
    }
    const partLocation = headers.match(/content-location:\s*(\S+)/i)?.[1] || "";
    return { html, url: location || partLocation };
  }
  return { html: "", url: location };
}

function savedPageUrl(html) {
  const doc = new DOMParser().parseFromString(html.slice(0, 200_000), "text/html");
  return doc.querySelector('link[rel="canonical"]')?.getAttribute("href")
    || doc.querySelector('meta[property="og:url"]')?.getAttribute("content")
    || "";
}

function hashText(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

// A passage shared as plain text becomes a work as it is, with no network.
export function textWork({ text, title = "", url = "" }) {
  const paragraphs = String(text)
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n|\n(?=\s*[-•*]\s)/)
    .map((paragraph) => paragraph
      .replace(/\[(?:\d+|citation needed)\]/gi, "")
      .replace(/\s+/g, " ")
      .trim())
    .filter(Boolean);
  const body = paragraphs.join("\n\n");
  const opening = paragraphs[0] || "Shared text";
  const firstSentence = opening.match(/^.{1,90}?[.!?](?=\s|$)/)?.[0]
    || (opening.length <= 72 ? opening : `${opening.slice(0, 72).replace(/\s+\S*$/, "")}…`);
  let sourceLabel = "Shared text";
  try {
    if (url) sourceLabel = `Shared from ${new URL(url).hostname.replace(/^www\./, "")}`;
  } catch {}
  const workTitle = String(title).trim() || firstSentence.trim();
  return {
    key: `text:${hashText(body)}`,
    kind: "article",
    lang: "en",
    title: workTitle,
    author: sourceLabel,
    description: "A passage shared to Hear.",
    image: "",
    source: "local",
    sourceLabel,
    sourceUrl: url,
    catalogItem: null,
    blocks: paragraphs.map((paragraph, index) => ({
      id: `block-${index}`,
      type: "p",
      text: paragraph,
      section: "Introduction",
      sectionId: "introduction",
    })),
  };
}

function itemLabel(item) {
  const share = classifyShare(item);
  if (share.file) return share.file.name || "Shared file";
  if (item.title) return item.title;
  if (share.kind === "link") {
    try {
      const url = new URL(share.url);
      const wiki = url.hostname.match(/wikipedia\.org$/) && url.pathname.startsWith("/wiki/");
      return wiki ? decodeURIComponent(url.pathname.slice(6)).replaceAll("_", " ") : `${url.hostname.replace(/^www\./, "")}${url.pathname.length > 1 ? url.pathname : ""}`;
    } catch {
      return share.url;
    }
  }
  return share.topic || share.text?.slice(0, 80) || "Shared item";
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]);
}

// `app` is the slice of main.js the inbox needs:
//   parseArticleInput, safeLanguage, getCachedWork, libraryEntries,
//   activateWork, navigateToLibrary, hasWork()
//   openArticle(input, options) -> work | null  (fetch, cache, open)
//   prepareArticle(input)       -> work         (fetch, cache, add to My library; throws)
//   importDocument(file)        -> work | null
//   articleFromHtml(html, url)  -> work         (throws)
//   openWork(work)              -> opens and remembers a prepared work
//   showToast(message)
//   elements: { inbox, inboxList, inboxNote }
export function createInbox(app) {
  let running = Promise.resolve();

  function articleAddress(parsed) {
    return parsed.type === "web"
      ? parsed.url
      : `https://${app.safeLanguage(parsed.lang)}.wikipedia.org/wiki/${encodeURIComponent(parsed.title.trim().replaceAll(" ", "_"))}`;
  }

  // A copy prepared earlier on this device, found without the network.
  async function findCachedArticle(rawInput) {
    const parsed = app.parseArticleInput(rawInput);
    const address = articleAddress(parsed);
    const keys = parsed.type === "web" ? [`web:${parsed.url}`] : [`wikipedia:${app.safeLanguage(parsed.lang)}:${parsed.title.trim()}`];
    for (const entry of app.libraryEntries()) {
      if ([entry.sourceUrl, entry.originalSourceUrl].includes(address)) keys.push(entry.key);
    }
    for (const key of keys) {
      const work = await app.getCachedWork(key).catch(() => null);
      if (work) return work;
    }
    return null;
  }

  // Opening an article with no connection: the copy on this device, or a
  // place in the inbox until Hear is back online.
  async function openOffline(rawInput, { historyMode = "push", queue: keep = true, viaShortcut = false } = {}) {
    const cached = await findCachedArticle(rawInput).catch(() => null);
    if (cached) {
      app.activateWork(cached, { historyMode });
      return cached;
    }
    if (keep) {
      const parsed = app.parseArticleInput(rawInput);
      await queue({ url: articleAddress(parsed), title: parsed.type === "web" ? "" : parsed.title });
      app.showToast(viaShortcut
        // The shortcut also copied the whole article.
        ? "You’re offline. Tap “Paste a shared article” to listen now. Hear will also save it from the web when you’re back online."
        : "You’re offline. Hear saved this to your inbox and will prepare it when you’re back online.");
      if (!app.hasWork()) app.navigateToLibrary({ historyMode: "replace", scrollTop: false });
    } else {
      app.showToast("You’re offline, and this hasn’t been saved on this device yet.");
    }
    return null;
  }

  async function render() {
    const items = await listInbox().catch(() => []);
    const { inbox, inboxList, inboxNote } = app.elements;
    inboxList.replaceChildren();
    inbox.hidden = !items.length;
    if (!items.length) return;
    inboxNote.textContent = navigator.onLine
      ? "Hear prepares these whenever it can connect, and adds them to My library."
      : "You’re offline. Hear will prepare these when you’re back online.";
    for (const item of items) {
      const row = document.createElement("li");
      const copy = document.createElement("span");
      copy.className = "inbox-copy";
      const title = document.createElement("strong");
      title.textContent = itemLabel(item);
      const detail = document.createElement("small");
      detail.textContent = item.status === "failed" ? (item.error || "Hear couldn’t prepare this.") : "Waiting for a connection";
      copy.append(title, detail);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "text-link";
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", `Remove ${title.textContent} from the inbox`);
      remove.addEventListener("click", async () => {
        await deleteInboxItem(item.id).catch(() => {});
        render();
      });
      row.append(copy);
      if (item.status === "failed" && navigator.onLine) {
        const retry = document.createElement("button");
        retry.type = "button";
        retry.className = "text-link";
        retry.textContent = "Try again";
        retry.addEventListener("click", async () => {
          await putInboxItem({ ...item, status: "new", error: "" }).catch(() => {});
          processPending();
        });
        row.append(retry);
      }
      row.append(remove);
      inboxList.append(row);
    }
  }

  // Safari Reader has already cleaned the article; the shortcut sends only its
  // body. Give it a page to sit in for Hear's cleaner, and if that still finds
  // no article, read its text as a passage rather than failing.
  async function readerArticle(html, url, title) {
    const page = `<!doctype html><html><head><title>${escapeHtml(title || "")}</title></head><body><article>${title ? `<h1>${escapeHtml(title)}</h1>` : ""}${html}</article></body></html>`;
    try {
      return await app.articleFromHtml(page, url);
    } catch {
      const doc = new DOMParser().parseFromString(html, "text/html");
      doc.querySelectorAll("sup, script, style").forEach((element) => element.remove());
      const text = [...doc.body.querySelectorAll("h1, h2, h3, p, li")].map((element) => element.textContent.trim()).filter(Boolean).join("\n\n")
        || doc.body.textContent;
      const work = textWork({ text, title, url });
      if (!work.blocks.length) throw new Error("That article arrived empty. Try sharing it again.");
      return work;
    }
  }

  async function fail(item, error) {
    await putInboxItem({ ...item, status: "failed", error: error?.message || "Hear couldn’t prepare this." }).catch(() => {});
  }

  function isOfflineError(error) {
    return !navigator.onLine || (error?.name === "TypeError" && /fetch|network|load failed/i.test(error.message || ""));
  }

  // Turns one item into a work. `open` plays it now; otherwise it is only
  // prepared and added to My library. Returns true once the item is done.
  async function handle(item, { open }) {
    const share = classifyShare(item);
    if (share.kind === "empty") return true;
    if (share.kind === "unsupported") {
      await fail(item, new Error(`Hear can’t read ${share.file.name || "that file"}. Share an EPUB, PDF, web page or text.`));
      return false;
    }
    if (share.extraFiles > 0 && open) app.showToast(`Opening the first of ${share.extraFiles + 1} shared files.`);

    if (share.kind === "document") {
      if (!open) return false;
      const work = await app.importDocument(share.file);
      return Boolean(work);
    }
    if (share.kind === "page" || share.kind === "page-html") {
      const raw = share.kind === "page-html" ? share.html : await share.file.text();
      const page = share.kind === "page-html"
        ? { html: raw, url: share.url }
        : /\.mhtml?$|\.mht$/i.test(share.file.name || "") || /^MIME-Version:/im.test(raw.slice(0, 2_000))
          ? decodeMhtml(raw)
          : { html: raw, url: "" };
      const url = page.url || item.url || (share.kind === "page" ? savedPageUrl(page.html) : "") || "";
      const work = share.kind === "page" ? await app.articleFromHtml(page.html, url) : await readerArticle(page.html, url, item.title);
      // Saved Wikipedia pages keep the site name in their <title>.
      work.title = (item.title || work.title).replace(/\s[-–—]\sWikipedia$/, "");
      if (open) app.openWork(work);
      else app.rememberWork(work);
      return true;
    }
    if (share.kind === "text" || share.kind === "text-file") {
      const text = share.kind === "text" ? share.text : await share.file.text();
      const work = textWork({ text, title: item.title, url: share.url || item.url });
      if (!work.blocks.length) {
        await fail(item, new Error("That shared text was empty."));
        return false;
      }
      if (open) app.openWork(work);
      else app.rememberWork(work);
      return true;
    }

    const input = share.kind === "link" ? share.url : share.topic;
    const cached = await findCachedArticle(input).catch(() => null);
    if (cached && (open || !navigator.onLine)) {
      if (open) app.openWork(cached);
      return true;
    }
    if (!navigator.onLine) return false;
    try {
      if (open) return Boolean(await app.openArticle(input, { queueOffline: false }));
      await app.prepareArticle(input);
      return true;
    } catch (error) {
      if (!isOfflineError(error)) await fail(item, error);
      return false;
    }
  }

  // Runs one pass at a time; a share that arrives mid-pass waits its turn
  // instead of being dropped.
  function processPending(options) {
    running = running.then(() => processPass(options), () => processPass(options));
    return running;
  }

  async function processPass({ openId = "" } = {}) {
    try {
      const items = await listInbox().catch(() => []);
      const shared = items.find((item) => item.id === openId);
      if (shared) {
        const done = await handle(shared, { open: true }).catch(async (error) => { await fail(shared, error); return false; });
        if (done) await deleteInboxItem(shared.id).catch(() => {});
        else if (!navigator.onLine) app.showToast("Saved to your inbox. Hear will prepare it when you’re back online.");
        else app.showToast("Hear couldn’t prepare that share. It’s waiting in your inbox.");
      }
      if (navigator.onLine) {
        for (const item of items) {
          if (item.id === openId || item.status === "failed") continue;
          const done = await handle(item, { open: false }).catch(async (error) => { await fail(item, error); return false; });
          if (done) {
            await deleteInboxItem(item.id).catch(() => {});
            app.showToast(`${itemLabel(item)} is ready in My library.`);
          }
        }
      }
    } finally {
      render();
    }
  }

  async function queue(fields) {
    await putInboxItem(newInboxItem(fields));
    render();
  }

  // Stores a share first, so nothing is lost if preparing it fails, then
  // opens it.
  async function receive(fields) {
    const item = newInboxItem(fields);
    await putInboxItem(item);
    await processPending({ openId: item.id });
  }

  // `#hear=…` from the Send to Hear shortcut.
  async function receiveHash(hash) {
    const payload = decodeSharePayload(hash);
    if (payload) await receive(payload);
    else app.showToast("Hear couldn’t read what the shortcut sent. Try sharing it again.");
  }

  // The Paste button: a shortcut payload, a link, or a passage of text.
  async function paste() {
    let text = "";
    try {
      text = await navigator.clipboard.readText();
    } catch {
      app.showToast("Hear couldn’t read the clipboard. Allow pasting and try again.");
      return;
    }
    if (!text.trim()) {
      app.showToast("The clipboard is empty. Share an article to “Send to Hear” first.");
      return;
    }
    const payload = decodeSharePayload(text);
    // The shortcut opened this article's link as well: once the pasted copy
    // is in, the link no longer needs to wait in the inbox.
    if (payload?.url) await dropQueuedLink(payload.url);
    // Raw HTML is what a hand-built shortcut copies (Make HTML from Rich Text).
    await receive(payload || (/<\/(?:p|h[1-6]|li|div|article)>/i.test(text) ? { html: text } : { text }));
  }

  async function dropQueuedLink(url) {
    let address;
    try {
      address = articleAddress(app.parseArticleInput(url));
    } catch {
      return;
    }
    for (const item of await listInbox().catch(() => [])) {
      if (item.html || item.text || item.files?.length || !item.url) continue;
      let queued;
      try {
        queued = articleAddress(app.parseArticleInput(item.url));
      } catch {
        continue;
      }
      if (queued === address) await deleteInboxItem(item.id).catch(() => {});
    }
  }

  // Saved web pages and text files picked with the Import button.
  async function importFile(file) {
    await receive({ files: [file] });
  }

  window.addEventListener("online", () => processPending());
  window.addEventListener("offline", () => render());

  return { processPending, queue, render, openOffline, receiveHash, paste, importFile };
}
