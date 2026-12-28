// My library: every saved work on one page, with a place to save more without
// opening them. Loaded on demand; main.js passes in what it needs from the app.
import { formatDuration } from "./format.js";

const QUEUE_KEY = "hearwiki:save-queue";
const SORT_KEY = "hearwiki:library-sort";
const WORDS_PER_MINUTE = 185;
const PARALLEL_SAVES = 2;
const FINISHED = 0.995;

// ── Sorting and filtering ───────────────────────────────────────────────────

// Where a listener is with a work, from its entry and stored progress.
export function describeEntry(entry, progress) {
  const words = progress?.totalWords || entry.words || 0;
  const ratio = progress?.totalWords ? Math.min(1, progress.word / progress.totalWords) : 0;
  const status = ratio >= FINISHED ? "finished" : ratio > 0 ? "started" : "new";
  return { entry, words, ratio, status, playedAt: progress?.updatedAt || 0 };
}

const FILTERS = {
  all: () => true,
  articles: ({ entry }) => entry.kind === "article",
  books: ({ entry }) => entry.kind !== "article",
  started: ({ status }) => status === "started",
  new: ({ status }) => status === "new",
  finished: ({ status }) => status === "finished",
};

const byTitle = (left, right) => left.entry.title.localeCompare(right.entry.title, undefined, { numeric: true, sensitivity: "base" });
// Works of unknown length go last either way.
const byLength = (direction) => (left, right) => (
  (left.words ? 0 : 1) - (right.words ? 0 : 1) || direction * (left.words - right.words) || byTitle(left, right)
);
const SORTS = {
  added: (left, right) => (right.entry.savedAt || 0) - (left.entry.savedAt || 0),
  played: (left, right) => right.playedAt - left.playedAt || SORTS.added(left, right),
  title: byTitle,
  shortest: byLength(1),
  longest: byLength(-1),
};

export function arrangeLibrary(described, { filter = "all", sort = "added", find = "" } = {}) {
  const words = find.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return described
    .filter(FILTERS[filter] || FILTERS.all)
    .filter(({ entry }) => {
      const text = `${entry.title} ${entry.author} ${entry.sourceLabel}`.toLocaleLowerCase();
      return words.every((word) => text.includes(word));
    })
    .sort(SORTS[sort] || SORTS.added);
}

export function countFilters(described) {
  return Object.fromEntries(Object.entries(FILTERS).map(([name, matches]) => [name, described.filter(matches).length]));
}

// Several links can be pasted at once, one per line or separated by spaces.
export function linksIn(text) {
  return [...new Set(String(text || "").match(/https?:\/\/[^\s<>"]+/gi) || [])];
}

// ── The page ────────────────────────────────────────────────────────────────

export function createLibraryView(app) {
  const byId = (id) => document.getElementById(id);
  const elements = {
    view: byId("saved-view"),
    summary: byId("saved-summary"),
    form: byId("save-form"),
    query: byId("save-query"),
    status: byId("save-status"),
    results: byId("save-results"),
    queue: byId("save-queue"),
    queueList: byId("save-queue-list"),
    controls: byId("saved-controls"),
    filters: byId("saved-filters"),
    sort: byId("saved-sort"),
    find: byId("saved-find"),
    list: byId("saved-list"),
    empty: byId("saved-empty"),
  };
  const view = { filter: "all", sort: localStorage.getItem(SORT_KEY) || "added", find: "" };
  let queue = readQueue();
  let cachedKeys = null;
  let searchController = null;

  const make = (tag, className = "", text = "") => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };
  const textButton = (label, name, onClick) => {
    const button = make("button", "text-link", label);
    button.type = "button";
    button.setAttribute("aria-label", name);
    button.addEventListener("click", onClick);
    return button;
  };

  const report = (message = "") => { elements.status.textContent = message || elements.status.dataset.empty; };

  // ── Saving ────────────────────────────────────────────────────────────────

  // The queue is kept across reloads, so closing Hear mid-save loses nothing.
  function readQueue() {
    try {
      const stored = JSON.parse(localStorage.getItem(QUEUE_KEY));
      return Array.isArray(stored) ? stored.map((job) => ({ ...job, status: job.status === "failed" ? "failed" : "waiting" })) : [];
    } catch {
      return [];
    }
  }

  function writeQueue() {
    const stored = queue.map(({ key, title, input, item, status, error }) => ({ key, title, input, item, status, error }));
    try {
      if (stored.length) localStorage.setItem(QUEUE_KEY, JSON.stringify(stored));
      else localStorage.removeItem(QUEUE_KEY);
    } catch {
      // Out of space: the queue still runs, it just won't survive a reload.
    }
  }

  function queueChanged() {
    writeQueue();
    renderQueue();
    syncSaveButtons();
  }

  // job: { key, title, item } for a catalogue entry, { key, title, input } for
  // a link. Returns false when there is nothing new to save.
  function save(job) {
    if (app.libraryEntries().some((entry) => entry.key === job.key)) {
      app.showToast(`${job.title} is already in My library.`);
      return false;
    }
    const existing = queue.find((entry) => entry.key === job.key);
    if (existing && existing.status !== "failed") return false;
    queue = [...queue.filter((entry) => entry !== existing), { ...job, status: "waiting", error: "" }];
    queueChanged();
    run();
    return true;
  }

  function run() {
    if (!navigator.onLine) {
      renderQueue();
      return;
    }
    while (queue.filter((job) => job.status === "saving").length < PARALLEL_SAVES) {
      const job = queue.find((entry) => entry.status === "waiting");
      if (!job) return;
      perform(job);
    }
  }

  async function perform(job) {
    const controller = new AbortController();
    Object.assign(job, { status: "saving", detail: "Starting", controller });
    queueChanged();
    const onStatus = (detail) => {
      job.detail = detail;
      const label = elements.queueList.querySelector(`[data-key="${CSS.escape(job.key)}"] small`);
      if (label) label.textContent = detail;
    };
    try {
      const work = await app.prepareWork(job, { onStatus, signal: controller.signal });
      if (controller.signal.aborted) return;
      queue = queue.filter((entry) => entry !== job);
      cachedKeys?.add(work.key);
      app.showToast(`${work.title} is saved in My library.`);
      queueChanged();
      if (!queue.length && !elements.results.children.length) report();
      render();
    } catch (error) {
      if (controller.signal.aborted) return;
      // Without a connection the job waits; anything else needs a decision.
      if (app.isOfflineError(error) && !navigator.onLine) Object.assign(job, { status: "waiting", detail: "" });
      else Object.assign(job, { status: "failed", error: error?.message || "Hear couldn’t save this." });
      queueChanged();
    } finally {
      run();
    }
  }

  function drop(job) {
    job.controller?.abort();
    queue = queue.filter((entry) => entry !== job);
    queueChanged();
    run();
  }

  function renderQueue() {
    elements.queue.hidden = !queue.length;
    elements.queueList.replaceChildren(...queue.map((job) => {
      const row = make("li");
      row.dataset.key = job.key;
      row.dataset.status = job.status;
      const mark = make("span", "save-mark");
      mark.setAttribute("aria-hidden", "true");
      const copy = make("span", "inbox-copy");
      copy.append(
        make("strong", "", job.title),
        make("small", "", job.status === "failed"
          ? job.error
          : job.status === "saving" ? job.detail : navigator.onLine ? "Next in line" : "Waiting for a connection"),
      );
      row.append(mark, copy);
      if (job.status === "failed") {
        row.append(textButton("Try again", `Try saving ${job.title} again`, () => {
          Object.assign(job, { status: "waiting", error: "" });
          queueChanged();
          run();
        }));
      }
      const cancelling = job.status !== "failed";
      row.append(textButton(cancelling ? "Cancel" : "Remove", `${cancelling ? "Cancel saving" : "Remove"} ${job.title}`, () => drop(job)));
      return row;
    }));
  }

  // Every Save button on the page (catalogue cards, search results) shows
  // whether its work is saved, on its way, or neither.
  function syncSaveButtons(root = document) {
    const saved = new Set(app.libraryEntries().map((entry) => entry.key));
    root.querySelectorAll("[data-save-key]").forEach((button) => {
      const key = button.dataset.saveKey;
      const state = saved.has(key) ? "saved" : queue.some((job) => job.key === key && job.status !== "failed") ? "saving" : "none";
      app.setSaveButton(button, state);
    });
  }

  // ── Adding ────────────────────────────────────────────────────────────────

  async function add(text) {
    searchController?.abort();
    elements.results.replaceChildren();
    report();
    const links = linksIn(text);
    if (links.length) {
      let added = 0;
      for (const link of links) {
        try {
          added += Number(save(app.jobForLink(link)));
        } catch (error) {
          app.showToast(error.message);
        }
      }
      if (added) elements.query.value = "";
      if (added > 1) elements.status.textContent = `Saving ${added} links.`;
      return;
    }
    if (!text.trim()) return;
    if (!navigator.onLine) {
      elements.status.textContent = "You’re offline, so Wikipedia can’t be searched. Links you paste will wait for a connection.";
      return;
    }
    searchController = new AbortController();
    const { signal } = searchController;
    elements.status.textContent = "Searching Wikipedia…";
    try {
      const items = await app.searchWikipedia(text, { signal });
      if (signal.aborted) return;
      elements.status.textContent = items.length ? "Save as many as you like, or open one to start listening." : "Nothing on Wikipedia matches that. Try a broader search.";
      elements.results.replaceChildren(...items.map(resultRow));
      syncSaveButtons(elements.results);
    } catch (error) {
      if (!signal.aborted) elements.status.textContent = error.message || "Wikipedia search didn’t respond.";
    }
  }

  function resultRow(item) {
    const row = make("li", "saved-row");
    const open = make("button", "saved-open");
    open.type = "button";
    open.setAttribute("aria-label", `Open ${item.title}`);
    const copy = make("span", "saved-copy");
    copy.append(make("strong", "", item.title), make("small", "", item.description));
    open.append(app.coverFor(item), copy);
    open.addEventListener("click", () => app.openLibraryItem(item));
    row.append(open, app.createSaveButton(item, { labelled: true }));
    return row;
  }

  // ── The list ──────────────────────────────────────────────────────────────

  function savedRow({ entry, words, ratio, status }) {
    const row = make("li", "saved-row");
    row.dataset.key = entry.key;
    const open = make("button", "saved-open");
    open.type = "button";
    const minutes = words / (WORDS_PER_MINUTE * app.rate());
    const left = formatDuration(minutes * (1 - ratio));
    const byline = entry.kind === "article" && entry.source === "wikipedia"
      ? entry.sourceLabel
      : [...new Set([entry.author, entry.sourceLabel])].filter(Boolean).join(" · ");
    const place = status === "finished" ? "Finished" : status === "started" ? `${Math.max(1, Math.round(ratio * 100))}% · ${left} left` : "Not started";
    open.setAttribute("aria-label", `${status === "started" ? "Resume" : "Open"} ${entry.title}, ${byline}, ${place}`);

    const copy = make("span", "saved-copy");
    copy.append(make("strong", "", entry.title), make("small", "", byline));
    const facts = make("span", "saved-facts");
    if (words && status !== "started") facts.append(make("span", "", formatDuration(minutes)));
    facts.append(make("span", "", place));
    if (cachedKeys && !cachedKeys.has(entry.key)) facts.append(make("span", "", "needs a connection"));
    if (status === "started") {
      const track = make("span", "continue-track");
      const fill = make("i");
      fill.style.width = `${ratio * 100}%`;
      track.append(fill);
      copy.append(track);
    }
    copy.append(facts);
    open.append(app.coverFor(entry), copy);
    open.addEventListener("click", () => app.openLibraryItem(entry));

    const remove = make("button", "icon-button saved-remove");
    remove.type = "button";
    remove.setAttribute("aria-label", `Remove ${entry.title} from My library`);
    remove.innerHTML = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17" /></svg>';
    remove.addEventListener("click", () => {
      const next = row.nextElementSibling || row.previousElementSibling;
      const nextKey = next?.dataset.key;
      app.removeWork(entry);
      // Keep keyboard focus in the list rather than losing it with the row.
      const target = nextKey && elements.list.querySelector(`[data-key="${CSS.escape(nextKey)}"] .saved-remove`);
      (target || elements.query).focus({ preventScroll: true });
    });
    row.append(open, remove);
    return row;
  }

  function render() {
    if (elements.view.hidden) return;
    const described = app.libraryEntries().map((entry) => describeEntry(entry, app.progressFor(entry.key)));
    const counts = countFilters(described);
    if (!counts[view.filter]) view.filter = "all";
    const shown = arrangeLibrary(described, view);

    const minutesLeft = described.reduce((sum, { words, ratio, status }) => sum + (status === "finished" ? 0 : words * (1 - ratio)), 0) / (WORDS_PER_MINUTE * app.rate());
    elements.summary.textContent = described.length
      ? `${described.length} saved${minutesLeft >= 1 ? ` · ${formatDuration(minutesLeft)} left to hear` : ""}`
      : "Save articles and books here, then listen whenever you like.";
    elements.controls.hidden = !described.length;
    elements.find.closest("label").hidden = described.length < 6;
    elements.filters.querySelectorAll("button").forEach((button) => {
      const name = button.dataset.filter;
      button.setAttribute("aria-pressed", String(name === view.filter));
      button.querySelector(".count").textContent = counts[name];
      button.hidden = name !== "all" && !counts[name];
    });
    elements.sort.value = view.sort;
    elements.list.replaceChildren(...shown.map(savedRow));
    elements.empty.hidden = Boolean(shown.length);
    elements.empty.textContent = described.length
      ? `Nothing in My library matches “${view.find}”.`
      : "Nothing saved yet. Paste a link or search Wikipedia above, or choose Save on any book on the home page. Everything you open is kept here too.";
  }

  // Works saved before Hear noted their length: count each one once.
  async function fillLengths() {
    const missing = app.libraryEntries().filter((entry) => !entry.words && cachedKeys?.has(entry.key));
    for (const entry of missing) await app.measureWork(entry.key).catch(() => {});
    if (missing.length) render();
  }

  async function show() {
    renderQueue();
    render();
    cachedKeys = await app.cachedWorkKeys().catch(() => null);
    render();
    fillLengths();
  }

  elements.form.addEventListener("submit", (event) => {
    event.preventDefault();
    add(elements.query.value);
  });
  // A single-line field drops line breaks, so a pasted list of links is read
  // from the clipboard instead.
  elements.query.addEventListener("paste", (event) => {
    const text = event.clipboardData?.getData("text/plain") || "";
    if (linksIn(text).length < 2) return;
    event.preventDefault();
    add(text);
  });
  // Clearing the field puts the search results away.
  elements.query.addEventListener("input", () => {
    if (elements.query.value) return;
    searchController?.abort();
    elements.results.replaceChildren();
    report();
  });
  elements.filters.addEventListener("click", (event) => {
    const button = event.target.closest("[data-filter]");
    if (!button) return;
    view.filter = button.dataset.filter;
    render();
  });
  elements.sort.addEventListener("change", () => {
    view.sort = elements.sort.value;
    localStorage.setItem(SORT_KEY, view.sort);
    render();
  });
  elements.find.addEventListener("input", () => {
    view.find = elements.find.value;
    render();
  });
  window.addEventListener("online", run);
  window.addEventListener("offline", renderQueue);

  report();

  return { show, render, save, run, syncSaveButtons };
}
