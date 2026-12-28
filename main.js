import {
  cacheWork,
  fetchGutenbergCatalog,
  fetchStandardCatalog,
  fetchStandardItemFromSlug,
  getCachedCover,
  getCachedWork,
  getCachedWorkKeys,
  loadGutenbergWork,
  loadStandardWork,
  removeCachedWork,
} from "./library.js";
import {
  KITTEN_DTYPES,
  KITTEN_DEFAULT_MODEL,
  KITTEN_MODELS,
  KITTEN2_VOICES,
  KITTEN_VOICES,
  KOKORO_DTYPES,
  KOKORO_MODEL,
  KOKORO_MODEL_FILES,
  SPEECH_ENGINES,
  SPEECH_MODEL_CHOICES,
  defaultKokoroDtype,
  formatMegabytes,
  getModelDownloadDetails,
  isKitten2,
  kittenDefaultVoice,
  kittenDtypeFor,
  kittenVoicesFor,
} from "./app-config.js";
import { collectionCatalogUrl, isCollectionAssetUrl } from "./collection-config.js";
import { parseEpubInWorker } from "./epub-client.js";
import { fetchWithTimeout, isAbortError } from "./fetch-utils.js";
import { bookFromUrl, isBookId, libraryRouteState, routeForWork, routeStateForWork, savedRouteState } from "./route-utils.js";
import { formatBytes, formatDuration, formatTime } from "./format.js";
import { createSleepTimer, sleepLabel } from "./sleep-timer.js";
import { registerHearServiceWorker } from "./pwa.js";
import { KITTEN2_VERSION, Kitten2Wasm, KokoroWebGPU, KokoroWasm, KittenWasm } from "./tts-backends.js";
import { createAudioCacheKey, getCachedAudio, putCachedAudio, requestPersistentStorage } from "./tts-cache.js";
import { coverProxyPath } from "./cover-policy.js";
import { cleanText, countWords, locateSentence, segmentNarrationSentences } from "./narration-text.js";
import { NeuralPlayer } from "./neural-player.js";
import { KITTEN_PAUSES_MS, PAUSES_MS, createNeuralSegments } from "./neural-segments.js";
import {
  doiFromArticleUrl,
  looksLikeArticleUrl,
  normalizeDoi,
  normalizePublicArticleUrl,
} from "./article-policy.js";

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
// The collection's catalog, loader, and shelf rendering stay out of the
// initial bundle.
const loadArticleBlocks = () => import("./article-blocks.js");
const loadCollectionModule = () => import("./collection.js");
const loadOpenLibraryModule = () => import("./open-library.js");
// Sources whose catalogue and downloads live in open-library.js.
const OPEN_LIBRARIES = { wikisource: "Wikisource", openstax: "OpenStax" };

const elements = {
  siteHeader: $(".site-header"),
  startView: $("#start-view"),
  savedView: $("#saved-view"),
  reader: $("#reader"),
  brandLink: $("#brand-link"),
  libraryButton: $("#library-button"),
  savedButton: $("#saved-button"),
  importButton: $("#import-button"),
  documentInput: $("#document-input"),
  catalogSearch: $("#catalog-search"),
  catalogQuery: $("#catalog-query"),
  catalogSearchLabel: $("#catalog-search-label"),
  catalogSubmit: $("#catalog-submit"),
  catalogSubmitLabel: $("#catalog-submit-label"),
  discoveryHint: $("#discovery-hint"),
  searchModes: $$("[data-search-mode]"),
  catalogControls: $("#catalog-controls"),
  sourceSwitcher: $("#source-switcher"),
  savedCount: $("#saved-count"),
  catalogTopics: $("#catalog-topics"),
  catalogTitle: $("#catalog-title"),
  catalogStatus: $("#catalog-status"),
  catalogProgress: $("#catalog-progress"),
  catalogProgressBar: $("#catalog-progress-bar"),
  catalogProgressLabel: $("#catalog-progress-label"),
  bookGrid: $("#book-grid"),
  loadMore: $("#load-more"),
  continueListening: $("#continue-listening"),
  continueList: $("#continue-list"),
  savedLater: $("#saved-later"),
  savedLaterList: $("#saved-later-list"),
  headerSearch: $("#header-search"),
  headerQuery: $("#header-query"),
  articleTitle: $("#article-title"),
  articleDescription: $("#article-description"),
  articleKicker: $("#article-kicker"),
  durationLabel: $("#duration-label"),
  wordCountLabel: $("#word-count-label"),
  sourceLink: $("#source-link"),
  originalSourceLink: $("#original-source-link"),
  offlineToggle: $("#offline-toggle"),
  offlineToggleLabel: $("#offline-toggle-label"),
  offlineStatus: $("#offline-status"),
  articleCopy: $("#article-copy"),
  outlineNav: $("#outline-nav"),
  outlineLabel: $("#outline-label"),
  endLabel: $("#end-label"),
  readingNoteText: $("#reading-note-text"),
  imageWrap: $("#article-image-wrap"),
  articleImage: $("#article-image"),
  imageCaption: $("#image-caption"),
  heroPlay: $("#hero-play"),
  restartButton: $("#restart-button"),
  jumpToCurrent: $("#jump-to-current"),
  player: $("#player"),
  nowPlayingButton: $("#now-playing-button"),
  mediaAudio: $("#media-audio"),
  playButton: $("#play-button"),
  backButton: $("#back-button"),
  forwardButton: $("#forward-button"),
  seekRange: $("#seek-range"),
  elapsedTime: $("#elapsed-time"),
  totalTime: $("#total-time"),
  nowSection: $("#now-section"),
  playerAnnouncement: $("#player-announcement"),
  nowTitle: $("#now-title"),
  miniCover: $("#mini-cover"),
  miniCoverImage: $("#mini-cover-image"),
  rateButton: $("#rate-button"),
  sleepButton: $("#sleep-button"),
  sleepLabel: $("#sleep-label"),
  sleepSheet: $("#sleep-sheet"),
  sleepStatus: $("#sleep-status"),
  sleepOptions: $("#sleep-options"),
  sleepRunning: $("#sleep-running"),
  voiceButton: $("#voice-button"),
  voiceName: $("#voice-name"),
  voiceType: $("#voice-type"),
  voiceSheet: $("#voice-sheet"),
  advancedSheet: $("#advanced-sheet"),
  advancedSettingsButton: $("#advanced-settings-button"),
  chaptersButton: $("#chapters-button"),
  chaptersSheet: $("#chapters-sheet"),
  chaptersSheetTitle: $("#chapters-sheet-title"),
  chapterList: $("#chapter-list"),
  voiceSelect: $("#voice-select"),
  naturalVoiceSelect: $("#natural-voice-select"),
  voiceTraits: $("#voice-traits"),
  naturalVoiceRow: $("#natural-voice-row"),
  systemVoiceRow: $("#system-voice-row"),
  modelOptions: $("#model-options"),
  engineOptions: $("#engine-options"),
  modelVariants: $("#model-variants"),
  modelVariantSummary: $("#model-variant-summary"),
  safariVoiceTip: $("#safari-voice-tip"),
  engineDescription: $("#engine-description"),
  kittenVoiceSelect: $("#kitten-voice-select"),
  kittenVoiceRow: $("#kitten-voice-row"),
  kittenVoiceTraits: $("#kitten-voice-traits"),
  activeModelLabel: $("#active-model-label"),
  clearAudioCache: $("#clear-audio-cache"),
  clearAllData: $("#clear-all-data"),
  modelCacheList: $("#model-cache-list"),
  modelCacheTotal: $("#model-cache-total"),
  refreshModelCache: $("#refresh-model-cache"),
  clearModelCache: $("#clear-model-cache"),
  storageUsageLabel: $("#storage-usage-label"),
  storageNote: $("#storage-note"),
  voiceNote: $("#voice-note"),
  rateRange: $("#rate-range"),
  rateOutput: $("#rate-output"),
  rateDescription: $("#rate-description"),
  followToggle: $("#follow-toggle"),
  previewVoice: $("#preview-voice"),
  neuralSheet: $("#neural-sheet"),
  neuralDownloadSize: $("#neural-download-size"),
  neuralDownloadUnit: $("#neural-download-unit"),
  neuralDownloadModel: $("#neural-download-model"),
  neuralDownloadStorage: $("#neural-download-storage"),
  downloadNeural: $("#download-neural"),
  setupButton: $("#setup-button"),
  setupSheet: $("#setup-sheet"),
  recoverySheet: $("#recovery-sheet"),
  recoveryDescription: $("#recovery-description"),
  recoveryOptions: $("#recovery-options"),
  bookmarkletLink: $("#bookmarklet-link"),
  copyBookmarklet: $("#copy-bookmarklet"),
  shareButton: $("#share-button"),
  loadingView: $("#loading-view"),
  loadingTitle: $("#loading-title"),
  loadingDetail: $("#loading-detail"),
  playerProgress: $("#player-progress"),
  engineStatus: $("#engine-status"),
  loadingCancel: $("#loading-cancel"),
  toast: $("#toast"),
  inbox: $("#inbox"),
  inboxList: $("#inbox-list"),
  inboxNote: $("#inbox-note"),
  pasteShare: $("#paste-share"),
};

const synth = window.speechSynthesis;
const supportsSpeech = "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;
const WORDS_PER_MINUTE = 185;
const STORAGE_PREFIX = "hearwiki:";
const LIBRARY_KEY = `${STORAGE_PREFIX}library-v2`;
const PROGRESS_KEY = `${STORAGE_PREFIX}progress-v2`;
const CATALOG_TOPICS = {
  fiction: { label: "Fiction", standard: "fiction", gutenberg: "fiction" },
  adventure: { label: "Adventure", standard: "adventure", gutenberg: "adventure" },
  mystery: { label: "Mystery", standard: "mystery", gutenberg: "mystery" },
  "short-stories": { label: "Short stories", standard: "shorts", gutenberg: "short stories" },
  philosophy: { label: "Ideas", standard: "philosophy", gutenberg: "philosophy" },
  poetry: { label: "Poetry", standard: "poetry", gutenberg: "poetry" },
};
// When one title turns up in several sources, keep the best edition, and nudge
// the owner's own collection up search results.
const EDITION_PRIORITY = { collection: 3, standard: 2, wikisource: 1 };
const SEARCH_SOURCE_BONUS = { collection: 40, standard: 12 };
// The library lives in localStorage; this keeps it well inside its 5 MB.
const MAX_LIBRARY_ENTRIES = 500;
const TTS_APP_VERSION = "2026.08.06";
const NATURAL_VOICES = {
  af_heart: { name: "Heart", note: "Warm and balanced — the strongest all-round choice." },
  af_bella: { name: "Bella", note: "Lively and expressive." },
  bf_emma: { name: "Emma", note: "Calm and composed; good for long listening." },
  bm_fable: { name: "Fable", note: "Characterful; suits storytelling." },
  am_michael: { name: "Michael", note: "Steady, lower narration." },
};
const rawBackendPreference = localStorage.getItem(`${STORAGE_PREFIX}tts-backend`);
// Migrate legacy "auto" (unreliable WebGPU benchmark) to explicit choice.
// Fresh installs default to "system" (instant, no download) per #4.
const initialBackendPreference = rawBackendPreference === "auto" ? "system" : rawBackendPreference || "system";
const rawKokoroDevice = localStorage.getItem(`${STORAGE_PREFIX}kokoro-device`);
const initialKokoroDevice = rawKokoroDevice === "webgpu" ? "webgpu" : "wasm";
const rawKokoroDtype = localStorage.getItem(`${STORAGE_PREFIX}kokoro-dtype`);
const KOKORO_DTYPE_DEFAULT = defaultKokoroDtype();
// Migration: retired precisions move to this device's default.
if (rawKokoroDtype && !KOKORO_DTYPES.includes(rawKokoroDtype)) {
  localStorage.setItem(`${STORAGE_PREFIX}kokoro-dtype`, KOKORO_DTYPE_DEFAULT);
}
const _migratedKokoroDtype = localStorage.getItem(`${STORAGE_PREFIX}kokoro-dtype`);
const initialKokoroDtype = KOKORO_DTYPES.includes(_migratedKokoroDtype) ? _migratedKokoroDtype : KOKORO_DTYPE_DEFAULT;
const rawKittenModel = localStorage.getItem(`${STORAGE_PREFIX}kitten-model`);
const initialKittenModel = KITTEN_MODELS.includes(rawKittenModel) ? rawKittenModel : KITTEN_DEFAULT_MODEL;
// Models Hear no longer offers (Kitten 0.1 and the 0.8 Nano/Micro/Mini) move
// to Kitten TTS 2 Nano.
if (rawKittenModel && rawKittenModel !== initialKittenModel) {
  localStorage.setItem(`${STORAGE_PREFIX}kitten-model`, initialKittenModel);
}
const rawKittenDtype = localStorage.getItem(`${STORAGE_PREFIX}kitten-dtype`);
// Migration: older installs may have stored fp16/q8/q4 which Kitten Nano 0.8 does not ship
if (rawKittenDtype && !KITTEN_DTYPES.includes(rawKittenDtype) && rawKittenDtype !== "int8") {
  localStorage.setItem(`${STORAGE_PREFIX}kitten-dtype`, "fp32");
}
// Each Kitten generation has its own weights format and voices.
const initialKittenDtype = kittenDtypeFor(initialKittenModel);
// Kitten 0.8 and Kitten 2 have different voices: remember one of each.
function kittenVoiceKey(model) {
  return `${STORAGE_PREFIX}${isKitten2(model) ? "kitten2-voice" : "kitten-voice"}`;
}
function storedKittenVoice(model) {
  const stored = localStorage.getItem(kittenVoiceKey(model));
  return kittenVoicesFor(model).includes(stored) ? stored : kittenDefaultVoice(model);
}
const initialKittenVoice = storedKittenVoice(initialKittenModel);
const IS_ANDROID = /Android/i.test(navigator.userAgent);
const IS_SAFARI = /^((?!chrome|chromium|android|crios|fxios|edg).)*safari/i.test(navigator.userAgent);
function supportsWebGPU() {
  return typeof navigator !== "undefined" && "gpu" in navigator;
}
const state = {
  article: null,
  chunks: [],
  neuralSegments: [],
  voices: [],
  selectedVoice: null,
  backendPreference: initialBackendPreference,
  kokoroDevice: initialKokoroDevice,
  kokoroDtype: initialKokoroDtype,
  kittenModel: initialKittenModel,
  kittenDtype: initialKittenDtype,
  kittenVoice: initialKittenVoice,
  engine: initialBackendPreference === "system" ? "system" : "neural",
  activeBackendId: null,
  ttsBackend: null,
  neuralWorkerPromise: null,
  neuralVoice: localStorage.getItem(`${STORAGE_PREFIX}neural-voice`) || "af_heart",
  neuralReady: false,
  savedModels: new Set(),
  pendingNeuralAction: null,
  lastAudioSave: 0,
  rate: Number(localStorage.getItem(`${STORAGE_PREFIX}rate`)) || 1,
  follow: localStorage.getItem(`${STORAGE_PREFIX}follow`) !== "false",
  playback: "idle",
  currentIndex: 0,
  boundaryWords: 0,
  runId: 0,
  currentUtterance: null,
  activeBlockId: null,
  activeChunk: null,
  activeRange: null,
  placePlayback: null,
  toastTimer: null,
  isSeeking: false,
  catalogSource: "all",
  catalogQuery: "",
  catalogTopic: "",
  catalogPage: 1,
  catalogItems: [],
  discoveryMode: "books",
  catalogRequestId: 0,
  catalogAbortController: null,
  catalogOffline: false,
  libraryCoverCache: new Map(),
  contentAbortController: null,
  contentRequestId: 0,
  lastAnnouncement: "",
  lastAnnouncementAt: 0,
  chapters: [],
  jumpReturnTimer: null,
  jumpVisibilityFrame: null,
};

let libraryViewPromise = null;
const neuralPlayer = createNeuralPlayer();
const sleepTimer = createSleepTimer({
  isActive: () => state.playback === "playing",
  onExpire: () => {
    if (state.engine === "neural") neuralPlayer.pause();
    else stopSpeech("paused");
    savePosition();
    showToast("Sleep timer finished. Press play to carry on.");
  },
  onFade: (volume) => { elements.mediaAudio.volume = volume; },
  onChange: renderSleepTimer,
});

function readStoredJson(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return value ?? fallback;
  } catch {
    return fallback;
  }
}

function libraryEntries() {
  const entries = readStoredJson(LIBRARY_KEY, []);
  return Array.isArray(entries) ? entries : [];
}

function progressEntries() {
  const entries = readStoredJson(PROGRESS_KEY, {});
  return entries && typeof entries === "object" ? entries : {};
}

function writeLibrary(entries) {
  try {
    localStorage.setItem(LIBRARY_KEY, JSON.stringify(entries.slice(0, MAX_LIBRARY_ENTRIES)));
  } catch {
    showToast("This browser is out of space, so My library couldn’t be updated.");
  }
}

function workLibraryEntry(work, previous) {
  return {
    key: work.key,
    kind: work.kind,
    source: work.source,
    sourceLabel: work.sourceLabel,
    sourceUrl: work.sourceUrl,
    originalSourceUrl: work.originalSourceUrl || "",
    provenanceLabel: work.provenanceLabel || "",
    title: work.title,
    author: work.author || work.sourceLabel || "Unknown author",
    description: work.description,
    image: work.image?.startsWith("data:") ? (work.catalogItem?.image || "") : work.image,
    lang: work.lang,
    catalogItem: work.catalogItem || null,
    words: work.blocks?.reduce((sum, block) => sum + wordCount(block.text), 0) || 0,
    // When it joined the library; opening it again doesn't move it.
    savedAt: previous?.savedAt || Date.now(),
  };
}

function rememberWork(work) {
  const entries = libraryEntries();
  const previous = entries.find((item) => item.key === work.key);
  writeLibrary([workLibraryEntry(work, previous), ...entries.filter((item) => item !== previous)]);
  if (work.image?.startsWith("data:")) state.libraryCoverCache.set(work.key, work.image);
  else state.libraryCoverCache.delete(work.key);
  refreshLibraryViews();
}

// Everything on the page that shows the library: counts, the start page's
// shelves, Save buttons, and My library once it has been opened.
function refreshLibraryViews() {
  updateContinueListening();
  if (libraryViewPromise) {
    libraryViewPromise.then((view) => { view.render(); view.syncSaveButtons(); });
  } else {
    const saved = new Set(libraryEntries().map((entry) => entry.key));
    $$("[data-save-key]").forEach((button) => setSaveButton(button, saved.has(button.dataset.saveKey) ? "saved" : "none"));
  }
}

function removeWork(item) {
  const entries = libraryEntries();
  const progress = progressEntries();
  const place = progress[item.key];
  delete progress[item.key];
  writeLibrary(entries.filter((entry) => entry.key !== item.key));
  localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress));
  state.libraryCoverCache.delete(item.key);
  refreshLibraryViews();
  const removed = getCachedWork(item.key).catch(() => null).then(async (work) => {
    await removeCachedWork(item.key).catch(() => {});
    return work;
  });
  showToast(`${item.title} removed from My library`, {
    label: "Undo",
    run: async () => {
      const work = await removed;
      if (work) await cacheWork(work).catch(() => {});
      const current = libraryEntries().filter((entry) => entry.key !== item.key);
      const entry = entries.find((candidate) => candidate.key === item.key);
      if (entry) writeLibrary([entry, ...current]);
      if (place) localStorage.setItem(PROGRESS_KEY, JSON.stringify({ ...progressEntries(), [item.key]: place }));
      refreshLibraryViews();
    },
  });
}

const SAVE_ICON = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path class="save-outline" d="M7 4.5h10v15l-5-3.6-5 3.6z" /></svg>';

function setSaveButton(button, saveState) {
  if (button.dataset.saveState === saveState) return;
  button.dataset.saveState = saveState;
  const { title } = button.saveItem;
  button.setAttribute("aria-label", saveState === "saved"
    ? `${title} is in My library. Remove it`
    : saveState === "saving" ? `Saving ${title}` : `Save ${title} to My library`);
  button.setAttribute("aria-pressed", String(saveState === "saved"));
  const label = $("span", button);
  if (label) label.textContent = { saved: "Saved", saving: "Saving…", none: "Save" }[saveState];
}

// Saves a work without opening it; pressed again, takes it back out.
function createSaveButton(item, { labelled = false } = {}) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = labelled ? "save-button save-button-labelled" : "save-button";
  button.innerHTML = labelled ? `${SAVE_ICON}<span></span>` : SAVE_ICON;
  button.saveItem = item;
  const key = item.key || item.id;
  button.dataset.saveKey = key;
  setSaveButton(button, libraryEntries().some((entry) => entry.key === key) ? "saved" : "none");
  button.addEventListener("click", async () => {
    const entry = libraryEntries().find((candidate) => candidate.key === key);
    if (entry) {
      removeWork(entry);
      return;
    }
    if (button.dataset.saveState === "saving") return;
    setSaveButton(button, "saving");
    (await loadLibraryView()).save({ key, title: item.title, item });
  });
  return button;
}

function progressFor(key) {
  return progressEntries()[key] || null;
}

function coverColor(item) {
  const colors = ["#4c5663", "#6f4136", "#344e49", "#6a5940", "#4d3d55", "#5b4b43", "#38505a"];
  const seed = [...`${item.title}${item.author}`].reduce((sum, character) => sum + character.codePointAt(0), 0);
  return colors[seed % colors.length];
}

function displayImageSource(item) {
  const image = item?.image || item?.catalogItem?.image;
  if (!image) return "";
  try {
    const url = new URL(image, location.href);
    if (url.protocol === "data:" || url.protocol === "blob:" || url.origin === location.origin) return url.href;
    // Wikimedia serves images with CORS enabled, while Wikimedia rejects the
    // Cloudflare image proxy. Loading it directly also remains valid under COEP.
    // The REST summary API now returns thumbnails on thumb.wikimedia.org.
    // OpenStax covers and the collection (GitHub Pages) are served with CORS too.
    if (url.hostname === "upload.wikimedia.org" || url.hostname === "thumb.wikimedia.org" || url.hostname === "assets.openstax.org" || isCollectionAssetUrl(url.href)) return url.href;
    const proxyPath = coverProxyPath(url.href);
    if (proxyPath) return new URL(proxyPath, location.origin).href;
    return crossOriginIsolated ? "" : url.href;
  } catch {
    return "";
  }
}

// Artwork for a book-shaped cover. OpenStax's covers are square and lose
// their titles when cropped, so those books get a plain cloth cover.
function coverImageSource(item) {
  return item.source === "openstax" ? "" : displayImageSource(item);
}

function cachedCoverFor(item) {
  if (!item?.key) return Promise.resolve("");
  const cached = state.libraryCoverCache.get(item.key);
  if (typeof cached === "string") return Promise.resolve(cached);
  if (cached) return cached;
  const request = getCachedCover(item.key)
    .catch(() => "")
    .then((image) => {
      state.libraryCoverCache.set(item.key, image);
      return image;
    });
  state.libraryCoverCache.set(item.key, request);
  return request;
}

function appendBookCoverImage(cover, item, source = coverImageSource(item)) {
  if (!source || cover.querySelector("img")) return;
  const image = document.createElement("img");
  image.crossOrigin = "anonymous";
  image.src = source;
  image.alt = "";
  image.loading = "lazy";
  image.addEventListener("load", () => cover.classList.add("has-image"), { once: true });
  image.addEventListener("error", () => image.remove(), { once: true });
  cover.prepend(image);
}

function renderBookCard(item, { removable = false } = {}) {
  // Collection PDFs can be articles to the reader but still have an author.
  const isArticle = item.kind === "article" && item.source !== "collection";
  const wrapper = document.createElement("article");
  wrapper.className = "book-item";
  wrapper.classList.toggle("article-result", isArticle);
  const button = document.createElement("button");
  button.className = "book-card";
  button.type = "button";
  button.setAttribute(
    "aria-label",
    isArticle ? `Open ${item.title} from ${item.sourceLabel || "its publisher"}` : `Open ${item.title} by ${item.author}`,
  );

  const cover = document.createElement("span");
  cover.className = "book-cover";
  cover.style.setProperty("--cover-hue", coverColor(item));
  if (coverImageSource(item)) appendBookCoverImage(cover, item);
  else if (item.key) {
    cachedCoverFor(item).then((image) => {
      if (image) appendBookCoverImage(cover, { ...item, image });
    });
  }
  const source = document.createElement("span");
  source.className = "book-source";
  source.textContent = item.sourceLabel || "My library";
  const coverTitle = document.createElement("span");
  coverTitle.className = "book-cover-title";
  coverTitle.textContent = item.title;
  const mark = document.createElement("span");
  mark.className = "book-cover-mark";
  mark.textContent = item.author || "";
  cover.append(coverTitle, mark);

  const title = document.createElement("h3");
  title.textContent = item.title;
  const author = document.createElement("small");
  author.textContent = isArticle
    ? item.description || `${item.sourceLabel || "Web"} article`
    // A publisher's own books say what they are about instead of naming it twice.
    : (item.author === item.sourceLabel && item.categories?.[0]) || item.author || "Unknown author";
  // The library is named under the author, where it reads as attribution
  // rather than a badge across the cover art.
  button.append(cover, title, author, source);

  const progress = progressFor(item.key || item.id);
  if (progress?.totalWords) {
    const track = document.createElement("span");
    track.className = "book-progress";
    const fill = document.createElement("i");
    fill.style.setProperty("--book-progress", `${Math.min(100, (progress.word / progress.totalWords) * 100)}%`);
    track.append(fill);
    button.append(track);
  }
  button.addEventListener("click", () => openLibraryItem(item));
  wrapper.append(button);

  if (removable) {
    const remove = document.createElement("button");
    remove.className = "remove-book";
    remove.type = "button";
    remove.setAttribute("aria-label", `Remove ${item.title} from My library`);
    remove.textContent = "×";
    remove.addEventListener("click", () => {
      wrapper.remove();
      removeWork(item);
    });
    wrapper.append(remove);
  } else {
    wrapper.append(createSaveButton(item));
  }
  return wrapper;
}

function renderCatalogItems(items, { append = false, removable = false } = {}) {
  if (!append) elements.bookGrid.replaceChildren();
  const fragment = document.createDocumentFragment();
  items.forEach((item) => fragment.append(renderBookCard(item, { removable })));
  elements.bookGrid.append(fragment);
}

function interleave(left, right, limit = 30) {
  const result = [];
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length && result.length < limit; index += 1) {
    if (left[index]) result.push(left[index]);
    if (right[index] && result.length < limit) result.push(right[index]);
  }
  return result;
}

function normalizeCatalogText(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function catalogMatchScore(item, query) {
  const needle = normalizeCatalogText(query);
  if (!needle) return 0;
  const title = normalizeCatalogText(item.title);
  const author = normalizeCatalogText(item.author);
  const titleAndAuthor = `${title} ${author}`.trim();
  const categories = normalizeCatalogText(item.categories?.join(" "));
  const description = normalizeCatalogText(item.description);
  const tokens = needle.split(" ").filter(Boolean);
  let score = 0;
  if (titleAndAuthor === needle) score += 1800;
  else if (titleAndAuthor.startsWith(needle)) score += 1100;
  if (title === needle) score += 1200;
  else if (title.startsWith(needle)) score += 850;
  else if (title.includes(needle)) score += 650;
  if (author === needle) score += 900;
  else if (author.includes(needle)) score += 600;
  if (categories.includes(needle)) score += 420;
  tokens.forEach((token) => {
    if (title.split(" ").includes(token)) score += 90;
    else if (title.includes(token)) score += 45;
    if (author.split(" ").includes(token)) score += 65;
    else if (author.includes(token)) score += 30;
    if (categories.includes(token)) score += 22;
    if (description.includes(token)) score += 6;
  });
  return score;
}

function catalogIdentity(item) {
  // "Frankenstein; or, The Modern Prometheus" by Mary Wollstonecraft Shelley
  // is the same book as "Frankenstein" by Mary Shelley.
  const title = String(item.title || "").replace(/[;:,]\s*or,?\s.*$/i, "");
  return `${normalizeCatalogText(title)}|${normalizeCatalogText(item.author).split(" ").at(-1)}`;
}

function prepareCatalogItems(standard, gutenberg, query, limit = 30, collection = [], open = []) {
  const candidates = query
    ? [...collection, ...standard, ...gutenberg, ...open]
        .map((item, index) => ({ item, index, score: catalogMatchScore(item, query) + (SEARCH_SOURCE_BONUS[item.source] || 0) }))
        .sort((left, right) => right.score - left.score || left.index - right.index)
        .map(({ item }) => item)
    : interleave(standard, gutenberg, limit * 2);
  const editions = new Map();
  candidates.forEach((item) => {
    const identity = catalogIdentity(item);
    const current = editions.get(identity);
    if (!current || (EDITION_PRIORITY[item.source] || 0) > (EDITION_PRIORITY[current.source] || 0)) editions.set(identity, item);
  });
  return [...editions.values()].slice(0, limit);
}


function setCatalogProgress(completed, total, label) {
  const safeTotal = Math.max(1, total);
  elements.catalogProgress.hidden = false;
  elements.catalogProgressBar.value = Math.round((completed / safeTotal) * 100);
  elements.catalogProgressLabel.textContent = label;
  elements.catalogProgress.closest(".catalog-section")?.setAttribute("aria-busy", String(completed < safeTotal));
}

// The collection, Wikisource and OpenStax: each lazy module returns one page
// of its catalogue ready to show.
async function renderModuleCatalog(source, { append = false } = {}) {
  state.catalogAbortController?.abort();
  const controller = new AbortController();
  state.catalogAbortController = controller;
  const requestId = ++state.catalogRequestId;
  const query = state.catalogQuery.trim();
  const section = elements.catalogProgress.closest(".catalog-section");
  elements.catalogProgress.hidden = true;
  elements.loadMore.hidden = true;
  if (!append) {
    state.catalogPage = 1;
    elements.bookGrid.replaceChildren();
    elements.catalogTitle.textContent = source === "collection" ? elements.catalogTitle.textContent : OPEN_LIBRARIES[source];
  }
  elements.catalogStatus.textContent = source === "collection" ? "Opening the collection…" : `Asking ${OPEN_LIBRARIES[source]}…`;
  section?.setAttribute("aria-busy", "true");
  try {
    const view = source === "collection"
      ? await (await loadCollectionModule()).collectionView(query, catalogMatchScore)
      : await (await loadOpenLibraryModule()).libraryView(source, {
        query,
        topic: state.catalogTopic,
        page: state.catalogPage,
        signal: controller.signal,
        score: catalogMatchScore,
      });
    if (requestId !== state.catalogRequestId) return;
    const known = new Set(append ? state.catalogItems.map((item) => item.id) : []);
    const items = view.items.filter((item) => !known.has(item.id));
    state.catalogItems = append ? [...state.catalogItems, ...items] : items;
    renderCatalogItems(items, { append });
    elements.catalogTitle.textContent = view.title;
    elements.catalogStatus.textContent = view.status;
    elements.loadMore.hidden = !view.more;
  } catch (error) {
    if (requestId !== state.catalogRequestId || isAbortError(error)) return;
    if (isOfflineError(error)) showOfflineCatalog(requestId);
    else elements.catalogStatus.textContent = error.message;
  } finally {
    if (requestId === state.catalogRequestId) section?.setAttribute("aria-busy", "false");
    if (state.catalogAbortController === controller) state.catalogAbortController = null;
  }
}

// Offline, the start page says so and shows the books and articles saved on
// this device, instead of the network's error ("Load failed" in Safari).
async function showOfflineCatalog(requestId) {
  state.catalogOffline = true;
  elements.catalogProgress.hidden = true;
  elements.catalogProgress.closest(".catalog-section")?.setAttribute("aria-busy", "false");
  elements.loadMore.hidden = true;
  const offline = !navigator.onLine;
  elements.catalogTitle.textContent = offline ? "You’re offline" : "Hear can’t reach the internet";
  const saved = (await Promise.all(libraryEntries().map((entry) => (
    getCachedWork(entry.key).then((work) => (work ? entry : null), () => null)
  )))).filter(Boolean);
  if (requestId !== state.catalogRequestId) return;
  state.catalogItems = saved;
  renderCatalogItems(saved, { removable: true });
  const later = offline ? "New books and articles will load when you’re back online." : "New books and articles will load once the connection returns.";
  elements.catalogStatus.textContent = saved.length
    ? `${saved.length} ${saved.length === 1 ? "work is" : "works are"} saved on this device and ready to listen to. ${later}`
    : `Nothing is saved on this device yet. ${later}`;
}

async function loadCatalog({ append = false } = {}) {
  state.catalogAbortController?.abort();
  if (!navigator.onLine) {
    showOfflineCatalog(++state.catalogRequestId);
    return;
  }
  state.catalogOffline = false;
  if (state.catalogSource === "collection" || OPEN_LIBRARIES[state.catalogSource]) {
    renderModuleCatalog(state.catalogSource, { append });
    return;
  }
  const controller = new AbortController();
  state.catalogAbortController = controller;
  const requestId = ++state.catalogRequestId;
  if (!append) {
    state.catalogPage = 1;
    elements.bookGrid.replaceChildren();
  }
  const query = state.catalogQuery.trim();
  const topic = CATALOG_TOPICS[state.catalogTopic] || null;
  const searching = Boolean(query);
  const standardUnits = state.catalogSource === "gutenberg" ? 0 : 1;
  const gutenbergUnits = state.catalogSource === "standard" ? 0 : (searching && !topic ? 2 : 1);
  const totalUnits = standardUnits + gutenbergUnits;
  let completedUnits = 0;
  let reportedGutenbergUnits = 0;
  const results = { standard: [], gutenberg: [], collection: [], open: [] };
  const failures = [];
  const progressAction = searching ? `Searching for “${query}”` : topic ? `Browsing ${topic.label}` : "Browsing popular books";
  const updateProgress = (units, label) => {
    if (requestId !== state.catalogRequestId) return;
    completedUnits = Math.min(totalUnits, completedUnits + units);
    setCatalogProgress(completedUnits, totalUnits, label);
  };
  const previewResults = () => {
    if (append || requestId !== state.catalogRequestId) return;
    const preview = prepareCatalogItems(results.standard, results.gutenberg, query, 30, results.collection, results.open);
    if (preview.length) renderCatalogItems(preview);
  };
  elements.catalogStatus.textContent = `${progressAction}…`;
  setCatalogProgress(0, totalUnits, "Starting catalog search");
  elements.loadMore.hidden = true;

  try {
    const tasks = [];
    // The collection is one small cached file, so it is searched alongside the
    // public catalogs without its own progress step; failures are ignored.
    if (searching && !append && state.catalogSource === "all" && collectionCatalogUrl()) {
      tasks.push(loadCollectionModule().then(async (collectionModule) => {
        results.collection = await collectionModule.searchCollection(query, catalogMatchScore);
        previewResults();
      }).catch(() => {}));
    }
    // Wikisource and OpenStax join in the same way.
    if (searching && !append && state.catalogSource === "all") {
      tasks.push(loadOpenLibraryModule().then(async (openLibrary) => {
        results.open = await openLibrary.searchOpenLibraries(query, { signal: controller.signal, score: catalogMatchScore });
        previewResults();
      }).catch(() => {}));
    }
    if (standardUnits) {
      tasks.push(fetchStandardCatalog({
        query,
        topic: topic?.standard || "",
        page: state.catalogPage,
        limit: 18,
        signal: controller.signal,
      }).then((items) => {
        results.standard = items;
        updateProgress(1, "Standard Ebooks checked");
        previewResults();
      }).catch((error) => {
        updateProgress(1, "Standard Ebooks could not be reached");
        failures.push({ source: "Standard Ebooks", error });
      }));
    }
    if (gutenbergUnits) {
      tasks.push(fetchGutenbergCatalog({
        query,
        topic: topic?.gutenberg || "",
        page: state.catalogPage,
        signal: controller.signal,
        onProgress: ({ completed }) => {
          const delta = completed - reportedGutenbergUnits;
          reportedGutenbergUnits = completed;
          updateProgress(delta, completed < gutenbergUnits
            ? "Project Gutenberg titles and authors checked"
            : "Project Gutenberg subjects checked");
        },
      }).then((items) => {
        results.gutenberg = items;
        previewResults();
      }).catch((error) => {
        failures.push({ source: "Project Gutenberg", error });
      }));
    }
    await Promise.all(tasks);
    if (requestId !== state.catalogRequestId) return;
    if (failures.length === (standardUnits ? 1 : 0) + (gutenbergUnits ? 1 : 0) && !results.collection.length && !results.open.length) throw failures[0].error;
    let items = prepareCatalogItems(results.standard, results.gutenberg, query, 30, results.collection, results.open);
    const existingIds = new Set(append ? state.catalogItems.map((item) => item.id || item.key) : []);
    items = items.filter((item) => !existingIds.has(item.id || item.key));
    state.catalogItems = append ? [...state.catalogItems, ...items] : items;
    renderCatalogItems(items, { append });
    elements.catalogTitle.textContent = query ? `Books for “${query}”` : topic ? topic.label : "Books worth hearing";
    const sourceSummary = state.catalogSource === "all"
      ? new Intl.ListFormat("en").format([...new Set([...results.collection, ...results.standard, ...results.gutenberg, ...results.open].map((item) => item.sourceLabel))])
      : state.catalogSource === "standard" ? "Standard Ebooks" : "Project Gutenberg";
    const failureNote = failures.length ? ` · ${failures.map((failure) => failure.source).join(" and ")} didn’t respond` : "";
    elements.catalogStatus.textContent = state.catalogItems.length
      ? `${state.catalogItems.length} ${state.catalogItems.length === 1 ? "book" : "books"} from ${sourceSummary}${failureNote}`
      : query
        ? `No free edition matched “${query}”. Try a shorter title, the author’s name, or import an EPUB you own.`
        : `No books were found in ${topic?.label || "this collection"}.`;
    setCatalogProgress(totalUnits, totalUnits, "Catalog checked");
    elements.catalogProgress.hidden = true;
    elements.loadMore.hidden = items.length < (state.catalogSource === "standard" ? 18 : 20);
  } catch (error) {
    if (requestId !== state.catalogRequestId) return;
    if (isAbortError(error)) return;
    if (isOfflineError(error)) {
      showOfflineCatalog(requestId);
      return;
    }
    elements.catalogStatus.textContent = error.message || "The public libraries could not be reached.";
    elements.catalogProgress.hidden = true;
    elements.catalogProgress.closest(".catalog-section")?.setAttribute("aria-busy", "false");
  } finally {
    if (state.catalogAbortController === controller) state.catalogAbortController = null;
  }
}

function chooseCatalogSource(source) {
  state.catalogSource = source;
  state.catalogPage = 1;
  $$('button[data-source]', elements.sourceSwitcher).forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.source === source));
  });
  loadCatalog();
}

// The Articles tab starts with today's reading rather than an empty page.
async function loadToday() {
  state.catalogAbortController?.abort();
  const controller = new AbortController();
  state.catalogAbortController = controller;
  const requestId = ++state.catalogRequestId;
  elements.catalogTitle.textContent = "Today on Wikipedia";
  elements.catalogStatus.textContent = "Fetching today’s articles…";
  try {
    if (!navigator.onLine) throw new TypeError("Failed to fetch");
    const items = await (await import("./wikipedia-today.js")).fetchToday({ signal: controller.signal });
    if (requestId !== state.catalogRequestId) return;
    state.catalogItems = items;
    renderCatalogItems(items);
    elements.catalogStatus.textContent = items.length
      ? "The featured article, then what people are reading · open one, or save it for later"
      : "Paste a public article link, or enter a topic to search Wikipedia.";
  } catch (error) {
    if (requestId !== state.catalogRequestId || isAbortError(error)) return;
    if (isOfflineError(error)) showOfflineCatalog(requestId);
    else elements.catalogStatus.textContent = "Paste a public article link, or enter a topic to search Wikipedia.";
  } finally {
    if (state.catalogAbortController === controller) state.catalogAbortController = null;
  }
}

function setDiscoveryMode(mode, { focus = true, refresh = true } = {}) {
  const nextMode = mode === "articles" ? "articles" : "books";
  const changed = state.discoveryMode !== nextMode;
  state.discoveryMode = nextMode;
  const isArticles = state.discoveryMode === "articles";
  elements.searchModes.forEach((button) => {
    const selected = button.dataset.searchMode === state.discoveryMode;
    button.setAttribute("aria-selected", String(selected));
    button.tabIndex = selected ? 0 : -1;
  });
  elements.catalogSearchLabel.textContent = isArticles ? "Open an article or search Wikipedia" : "Search free books";
  elements.catalogQuery.placeholder = isArticles ? "Paste an article URL or search Wikipedia" : "Title, author, or subject";
  elements.catalogSubmit.setAttribute("aria-label", isArticles ? "Open or search articles" : "Search free books");
  elements.catalogSubmitLabel.textContent = isArticles ? "Open" : "Search";
  elements.discoveryHint.textContent = isArticles
    ? "Paste a link to a public article or paper, or search Wikipedia."
    : elements.discoveryHint.dataset.books;
  elements.setupButton.hidden = !isArticles;
  elements.catalogControls.hidden = isArticles;
  if (changed && isArticles) {
    state.catalogAbortController?.abort();
    state.catalogRequestId += 1;
    state.catalogItems = [];
    elements.bookGrid.replaceChildren();
    elements.catalogProgress.hidden = true;
    elements.catalogProgress.closest(".catalog-section")?.setAttribute("aria-busy", "false");
    elements.loadMore.hidden = true;
    if (refresh) loadToday();
  } else if (changed && refresh) {
    loadCatalog();
  }
  if (focus) elements.catalogQuery.focus();
}

// A small cover: the artwork when there is some, otherwise an initial.
function coverFor(entry) {
  const cover = document.createElement("span");
  cover.className = "continue-cover";
  const fallback = document.createElement("i");
  fallback.textContent = entry.title[0]?.toUpperCase() || "H";
  cover.append(fallback);
  const showImage = (source) => {
    if (!source) return;
    const image = document.createElement("img");
    image.crossOrigin = "anonymous";
    image.alt = "";
    image.loading = "lazy";
    image.src = source;
    image.addEventListener("load", () => { fallback.hidden = true; }, { once: true });
    image.addEventListener("error", () => { image.remove(); fallback.hidden = false; }, { once: true });
    cover.append(image);
  };
  const imageSource = coverImageSource(entry);
  if (imageSource) showImage(imageSource);
  else cachedCoverFor(entry).then((image) => { if (image) showImage(displayImageSource({ ...entry, image })); });
  return cover;
}

function shelfRow(entry, progress) {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.key = entry.key;
  button.setAttribute("aria-label", `${progress ? "Resume" : "Listen to"} ${entry.title} by ${entry.author}`);
  const copy = document.createElement("span");
  copy.className = "continue-copy";
  const title = document.createElement("strong");
  title.textContent = entry.title;
  const author = document.createElement("small");
  author.textContent = entry.author;
  copy.append(title, author);
  const label = document.createElement("span");
  if (progress) {
    const track = document.createElement("span");
    track.className = "continue-track";
    const fill = document.createElement("i");
    const ratio = Math.min(1, progress.word / progress.totalWords);
    fill.style.width = `${ratio * 100}%`;
    track.append(fill);
    copy.append(track);
    label.textContent = `${Math.round(ratio * 100)}% listened · ${progress.section || "resume"}`;
  } else {
    label.textContent = [entry.words && listeningTime(entry.words), entry.sourceLabel].filter(Boolean).join(" · ");
  }
  copy.append(label);
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "m9 7 8 5-8 5V7Z");
  icon.append(path);
  button.append(coverFor(entry), copy, icon);
  button.addEventListener("click", () => openLibraryItem(entry));
  return button;
}

function listeningTime(words) {
  return formatDuration(words / (WORDS_PER_MINUTE * state.rate));
}

// The start page's two shelves: works under way, then works saved but not
// started. My library has the rest.
function updateContinueListening() {
  const entries = libraryEntries();
  const progress = progressEntries();
  const recent = entries
    .map((entry) => ({ entry, progress: progress[entry.key] }))
    .filter(({ progress: place }) => place?.totalWords && place.word > 0 && place.word / place.totalWords < 0.995)
    .sort((left, right) => right.progress.updatedAt - left.progress.updatedAt)
    .slice(0, 4);
  const later = entries
    .filter((entry) => !progress[entry.key]?.word)
    .sort((left, right) => (right.savedAt || 0) - (left.savedAt || 0))
    .slice(0, 4);
  elements.savedCount.textContent = String(entries.length);
  elements.savedCount.hidden = !entries.length;
  elements.continueList.replaceChildren(...recent.map(({ entry, progress: place }) => shelfRow(entry, place)));
  elements.continueListening.hidden = !recent.length;
  elements.savedLaterList.replaceChildren(...later.map((entry) => shelfRow(entry)));
  elements.savedLater.hidden = !later.length;
}

// The owner's collection as one of the catalog's sources. It stays hidden
// when no collection is configured or its catalog cannot be reached.
async function setUpCollection() {
  if (!collectionCatalogUrl()) return;
  try {
    await (await loadCollectionModule()).setUpCollection();
  } catch (error) {
    console.info("[Hear collection] unavailable", error.message);
  }
}

// A collection book (the only items with a file hash) whose file changed on
// the shelf is downloaded again.
function isCurrentCachedWork(cached, item) {
  const stored = cached?.catalogItem?.hash;
  return Boolean(cached) && !(item?.hash && stored && item.hash !== stored);
}

function showArticleImageFallback() {
  elements.imageWrap.hidden = true;
}

function showMiniCoverFallback() {
  elements.miniCoverImage.hidden = true;
  const fallback = $("span", elements.miniCover);
  fallback.hidden = false;
  fallback.textContent = state.article?.title?.[0]?.toUpperCase() || "H";
}

elements.articleImage.addEventListener("error", showArticleImageFallback);
elements.miniCoverImage.addEventListener("error", showMiniCoverFallback);

function showView(view) {
  elements.startView.hidden = view !== "start";
  elements.savedView.hidden = view !== "saved";
  elements.reader.hidden = view !== "reader";
  elements.libraryButton.hidden = view === "start";
  elements.importButton.hidden = view === "reader";
  elements.shareButton.hidden = view !== "reader" || state.article?.source === "local";
  if (view === "saved") elements.savedButton.setAttribute("aria-current", "page");
  else elements.savedButton.removeAttribute("aria-current");
  document.body.classList.toggle("library-open", view === "start");
  if (view !== "reader") elements.jumpToCurrent.hidden = true;
}

function showLibraryView({ scrollTop = true } = {}) {
  showView("start");
  document.title = "Hear — the written world, spoken";
  if (scrollTop) window.scrollTo({ top: 0, behavior: "smooth" });
  updateContinueListening();
  setUpCollection();
  if (state.catalogItems.length || state.catalogAbortController) return;
  if (state.discoveryMode === "books") loadCatalog();
  else loadToday();
}

function showReaderView({ scrollTop = true } = {}) {
  if (!state.article) return;
  showView("reader");
  document.title = `${state.article.title} — Hear`;
  if (scrollTop) window.scrollTo({ top: 0, behavior: "instant" });
  queueJumpToCurrentVisibility();
}

function navigateToLibrary({ historyMode = "push", scrollTop = true } = {}) {
  state.contentAbortController?.abort();
  showLibraryView({ scrollTop });
  const method = historyMode === "replace" ? "replaceState" : historyMode === "push" ? "pushState" : null;
  if (method) history[method](libraryRouteState(), "", location.pathname);
}

// My library: everything saved, and the place to save more.
function loadLibraryView() {
  libraryViewPromise ||= import("./library-view.js").then(({ createLibraryView }) => createLibraryView({
    libraryEntries,
    progressFor,
    rate: () => state.rate,
    coverFor,
    createSaveButton,
    setSaveButton,
    openLibraryItem,
    removeWork,
    showToast,
    isOfflineError,
    cachedWorkKeys: getCachedWorkKeys,
    searchWikipedia: (query, options) => fetchWikipediaSearch(parseArticleInput(query), { ...options, limit: 8 }),
    jobForLink,
    prepareWork,
    measureWork: async (key) => {
      const work = await getCachedWork(key);
      if (!work) return;
      const words = work.blocks.reduce((sum, block) => sum + wordCount(block.text), 0);
      writeLibrary(libraryEntries().map((entry) => (entry.key === key ? { ...entry, words } : entry)));
    },
  }));
  libraryViewPromise.catch(() => { libraryViewPromise = null; });
  return libraryViewPromise;
}

async function navigateToSaved({ historyMode = "push", scrollTop = true } = {}) {
  state.contentAbortController?.abort();
  showView("saved");
  document.title = "My library — Hear";
  if (scrollTop) window.scrollTo({ top: 0, behavior: "instant" });
  const method = historyMode === "replace" ? "replaceState" : historyMode === "push" ? "pushState" : null;
  if (method) history[method](savedRouteState(), "", `${location.pathname}?view=library`);
  try {
    (await loadLibraryView()).show();
  } catch {
    showToast("My library couldn’t load. Check your connection and try again.");
  }
}

// A pasted link as something to save: a book page at one of Hear's sources,
// or an article.
function jobForLink(link) {
  const book = bookFromUrl(link);
  if (book) return { key: `${book.source}:${book.book}`, title: book.source === "gutenberg" ? `Project Gutenberg #${book.book}` : book.book.split("/").pop().replace(/[-_]/g, " "), input: link };
  const parsed = parseArticleInput(link);
  if (parsed.type === "wikipedia") return { key: `wikipedia:${safeLanguage(parsed.lang)}:${parsed.title}`, title: parsed.title, input: link };
  const url = new URL(parsed.url);
  return { key: `web:${parsed.url}`, title: `${url.hostname.replace(/^www\./, "")}${url.pathname === "/" ? "" : url.pathname}`, input: link };
}

// Fetches a work and adds it to My library without opening it.
async function prepareWork({ input = "", item = null }, { onStatus = () => {}, signal } = {}) {
  const linked = input && bookFromUrl(input);
  const book = linked ? await findBook(linked.source, linked.book) : item;
  if (linked && !book) throw new Error("That book couldn’t be found.");
  let work;
  if (book && (book.kind !== "article" || book.source === "collection")) {
    work = await fetchBook(book, onStatus, signal);
  } else {
    onStatus("Fetching the article");
    const parsed = parseArticleInput(input || (item.source === "web" ? item.sourceUrl : `${item.lang}:${item.title}`));
    work = parsed.type === "web"
      ? await fetchWebArticle(parsed.url, { signal, onStatus })
      : await fetchArticle(parsed.title, parsed.lang, true, { signal });
  }
  signal?.throwIfAborted();
  await cacheWork(work).catch(() => {});
  rememberWork(work);
  return work;
}

function beginContentTask(title, detail) {
  state.contentAbortController?.abort();
  const controller = new AbortController();
  const requestId = ++state.contentRequestId;
  state.contentAbortController = controller;
  elements.loadingTitle.textContent = title;
  elements.loadingDetail.textContent = detail;
  elements.loadingCancel.hidden = false;
  elements.loadingView.dataset.kind = "content";
  elements.loadingView.hidden = false;
  setLoadingIsolation(true);
  announcePlayerStatus(`${title} ${detail}`, { force: true });
  return { controller, requestId };
}

function finishContentTask(controller, requestId) {
  if (state.contentAbortController !== controller || requestId !== state.contentRequestId) return;
  state.contentAbortController = null;
  hideLoading();
}

async function openLibraryItem(item, options = {}) {
  const key = item.key || item.id;
  const cached = await getCachedWork(key).catch(() => null);
  if (isCurrentCachedWork(cached, item)) {
    activateWork(cached, options);
    return;
  }
  if (item.kind === "article" && item.source !== "collection") {
    loadArticle(
      item.source === "web" && item.sourceUrl ? item.sourceUrl : `${item.lang || "en"}:${item.title}`,
      {
        ...options,
        originalSourceUrl: item.originalSourceUrl || "",
        provenanceLabel: item.provenanceLabel || "",
      },
    );
    return;
  }
  if (item.source === "local") {
    showToast("This imported document is no longer in browser storage. Import the file again.");
    return;
  }
  loadCatalogItem(item.catalogItem || item, options);
}


// Downloads and prepares a catalogue book from whichever source lists it.
async function fetchBook(item, onStatus, signal) {
  if (item.source === "collection") {
    return (await loadCollectionModule()).loadCollectionWork(item, onStatus, { signal });
  }
  if (OPEN_LIBRARIES[item.source]) {
    return (await loadOpenLibraryModule()).loadOpenLibraryWork(item, onStatus, { signal });
  }
  if (item.source !== "standard") return loadGutenbergWork(item, onStatus, { signal });
  let resolved = item;
  if (!item.downloadUrl) {
    onStatus("Opening the Standard Ebooks edition");
    resolved = await fetchStandardItemFromSlug(item.id.replace(/^standard:/, ""), { signal });
  }
  return loadStandardWork(resolved, onStatus, { signal, parse: parseEpubInWorker });
}

async function loadCatalogItem(item, { historyMode = "push" } = {}) {
  stopSpeech("idle");
  const { controller, requestId } = beginContentTask(`Opening ${item.title}…`, `Connecting to ${item.sourceLabel}`);
  const reportStatus = (message) => { if (requestId === state.contentRequestId) elements.loadingDetail.textContent = message; };
  try {
    const stored = await getCachedWork(item.id).catch(() => null);
    const cached = isCurrentCachedWork(stored, item) ? stored : null;
    const work = cached || await fetchBook(item, reportStatus, controller.signal);
    if (controller.signal.aborted || requestId !== state.contentRequestId) return;
    if (!cached) await cacheWork(work).catch(() => {});
    activateWork(work, { historyMode });
  } catch (error) {
    if (isAbortError(error)) return;
    showToast(isOfflineError(error)
      ? `${navigator.onLine ? "Hear can’t reach the internet" : "You’re offline"}, and this book isn’t saved on this device yet.`
      : error.message || "That book could not be opened.");
  } finally {
    finishContentTask(controller, requestId);
  }
}

async function importEpub(file, { historyMode = "push" } = {}) {
  if (!file) return;
  if (!/\.epub$/i.test(file.name) && file.type !== "application/epub+zip") {
    showToast("Choose a DRM-free EPUB file.");
    return;
  }
  if (file.size > 100 * 1024 * 1024) {
    showToast("That EPUB is over the 100 MB import limit.");
    return;
  }
  const { controller, requestId } = beginContentTask(`Opening ${file.name}…`, "Checking the EPUB archive");
  try {
    const key = `local:${file.name}:${file.size}:${file.lastModified}`;
    const work = await parseEpubInWorker(
      await file.arrayBuffer(),
      { key, source: "local", sourceLabel: "My EPUB" },
      {
        signal: controller.signal,
        onStatus: (message) => { if (requestId === state.contentRequestId) elements.loadingDetail.textContent = message; },
      },
    );
    if (controller.signal.aborted || requestId !== state.contentRequestId) return null;
    await cacheWork(work).catch(() => {});
    activateWork(work, { historyMode });
    return work;
  } catch (error) {
    if (isAbortError(error)) return null;
    showToast(error.message || "That EPUB could not be opened.");
  } finally {
    finishContentTask(controller, requestId);
  }
}

async function importPdf(file, { historyMode = "push" } = {}) {
  if (!file) return;
  if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") {
    showToast("Choose a PDF file.");
    return;
  }
  if (file.size > 50 * 1024 * 1024) {
    showToast("That PDF is over the 50 MB import limit.");
    return;
  }
  const { controller, requestId } = beginContentTask(`Opening ${file.name}…`, "Loading the local PDF parser");
  try {
    const { parsePdfFile } = await import("./pdf-import.js");
    const work = await parsePdfFile(file, {
      signal: controller.signal,
      onStatus: (message) => { if (requestId === state.contentRequestId) elements.loadingDetail.textContent = message; },
    });
    if (controller.signal.aborted || requestId !== state.contentRequestId) return null;
    await cacheWork(work).catch(() => {});
    activateWork(work, { historyMode });
    return work;
  } catch (error) {
    if (isAbortError(error)) return null;
    showToast(error.message || "That PDF could not be opened.");
  } finally {
    finishContentTask(controller, requestId);
  }
}

async function importDocument(file, options = {}) {
  if (!file) return;
  try {
    if (/\.pdf$/i.test(file.name) || file.type === "application/pdf") return await importPdf(file, options);
    if (/\.epub$/i.test(file.name) || file.type === "application/epub+zip") return await importEpub(file, options);
    // Saved web pages and text go through the share inbox.
    return await (await shareInbox()).importFile(file);
  } finally {
    elements.documentInput.value = "";
  }
}

function conciseText(value, maxLength = 440) {
  const text = cleanText(value || "");
  if (text.length <= maxLength) return text;
  const excerpt = text.slice(0, maxLength);
  const boundary = Math.max(excerpt.lastIndexOf(". "), excerpt.lastIndexOf("; "), excerpt.lastIndexOf(" "));
  return `${excerpt.slice(0, boundary > maxLength * 0.65 ? boundary + 1 : maxLength).trim()}…`;
}

function wordCount(text) {
  return countWords(text);
}

function parseArticleInput(rawInput) {
  const input = rawInput.trim();
  if (!input) throw new Error("Paste an article link or enter a Wikipedia topic.");

  let possibleUrl = input;
  if (looksLikeArticleUrl(input) && !/^https?:\/\//i.test(input)) {
    possibleUrl = `https://${input}`;
  }

  if (/^https?:\/\//i.test(possibleUrl)) {
    const publicUrl = normalizePublicArticleUrl(possibleUrl);
    if (!publicUrl) throw new Error("Use a public article URL without a login or private network address.");
    const url = new URL(publicUrl);
    const hostMatch = url.hostname.match(/^([a-z-]+)(?:\.m)?\.wikipedia\.org$/i);
    if (!hostMatch) {
      return {
        type: "web",
        url: publicUrl,
        fromUrl: true,
      };
    }

    let title = "";
    if (url.pathname.startsWith("/wiki/")) {
      title = url.pathname.slice(6);
    } else if (url.searchParams.get("title")) {
      title = url.searchParams.get("title");
    }

    if (!title) throw new Error("I couldn’t find an article title in that link.");
    return {
      type: "wikipedia",
      lang: hostMatch[1].toLowerCase(),
      title: decodeURIComponent(title).replaceAll("_", " "),
      fromUrl: true,
    };
  }

  const languagePrefix = input.match(/^([a-z-]{2,12}):\s*(.+)$/i);
  return {
    type: "wikipedia",
    lang: languagePrefix ? languagePrefix[1].toLowerCase() : "en",
    title: languagePrefix ? languagePrefix[2] : input,
    fromUrl: false,
  };
}

function safeLanguage(lang) {
  return /^[a-z-]{2,12}$/i.test(lang) ? lang.toLowerCase() : "en";
}

function articleImageFromSummary(summary) {
  const thumbnail = summary?.thumbnail?.source;
  if (thumbnail) return thumbnail.replace(/\/\d+px-/, "/1280px-");
  return summary?.originalimage?.source || "";
}

function wikipediaSearchImage(page, origin) {
  const source = page?.thumbnail?.url || "";
  if (!source) return "";
  try {
    return new URL(source, origin).href;
  } catch {
    return "";
  }
}

function wikipediaSearchDescription(page) {
  if (page?.description) return cleanText(page.description);
  const document = new DOMParser().parseFromString(page?.excerpt || "", "text/html");
  return conciseText(document.body.textContent, 180) || "Wikipedia article";
}

async function fetchWikipediaSearch(parsed, { signal, limit = 15 } = {}) {
  const lang = safeLanguage(parsed.lang);
  const origin = `https://${lang}.wikipedia.org`;
  const url = new URL("/w/rest.php/v1/search/page", origin);
  url.searchParams.set("q", parsed.title.trim());
  url.searchParams.set("limit", String(limit));
  const response = await fetchWithTimeout(url.href, { headers: { Accept: "application/json" }, signal });
  if (!response.ok) throw new Error("Wikipedia search didn’t respond. Try again in a moment.");
  const payload = await response.json();
  return (payload.pages || []).map((page) => {
    const title = cleanText(page.title || page.key?.replaceAll("_", " ") || "Untitled article");
    const pageKey = page.key || title.replaceAll(" ", "_");
    return {
      key: `wikipedia:${lang}:${title}`,
      kind: "article",
      lang,
      title,
      author: "Wikipedia contributors",
      description: wikipediaSearchDescription(page),
      image: wikipediaSearchImage(page, origin),
      source: "wikipedia",
      sourceLabel: "Wikipedia",
      sourceUrl: `${origin}/wiki/${encodeURIComponent(pageKey)}`,
      catalogItem: null,
    };
  }).filter((item) => item.title);
}

async function searchWikipedia(parsed, { scroll = true } = {}) {
  state.catalogAbortController?.abort();
  const controller = new AbortController();
  const requestId = ++state.catalogRequestId;
  state.catalogAbortController = controller;
  elements.catalogControls.hidden = true;
  elements.bookGrid.replaceChildren();
  elements.catalogTitle.textContent = `Results for “${parsed.title.trim()}”`;
  elements.catalogStatus.textContent = "Searching Wikipedia…";
  elements.loadMore.hidden = true;

  try {
    const items = await fetchWikipediaSearch(parsed, { signal: controller.signal });
    if (requestId !== state.catalogRequestId) return;
    state.catalogItems = items;
    renderCatalogItems(items);
    elements.catalogStatus.textContent = items.length
      ? `${items.length} matching ${items.length === 1 ? "article" : "articles"} · choose one to prepare for listening`
      : "No matching articles were found. Try a broader search.";
    if (scroll) elements.catalogTitle.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    if (requestId !== state.catalogRequestId || isAbortError(error)) return;
    elements.catalogStatus.textContent = isOfflineError(error)
      ? `${navigator.onLine ? "Hear can’t reach Wikipedia right now" : "You’re offline, so Wikipedia can’t be searched"}. Everything in My library still plays.`
      : error.message || "Wikipedia search didn’t respond.";
  } finally {
    if (state.catalogAbortController === controller) state.catalogAbortController = null;
  }
}

function handleArticleInput(rawInput, { fromHeader = false } = {}) {
  let parsed;
  try {
    parsed = parseArticleInput(rawInput);
  } catch (error) {
    showToast(error.message);
    return;
  }
  if (parsed.fromUrl) {
    openLink(rawInput);
    return;
  }
  if (fromHeader) {
    setDiscoveryMode("articles", { focus: false, refresh: false });
    elements.catalogQuery.value = rawInput.trim();
    navigateToLibrary();
  }
  searchWikipedia(parsed);
}

// A link to a book at one of Hear's sources opens the book, not its web page.
async function openLink(link) {
  const linked = bookFromUrl(link.trim());
  if (!linked) {
    loadArticle(link);
    return;
  }
  const item = await findBook(linked.source, linked.book).catch(() => null);
  if (item) openLibraryItem(item);
  else showToast("That book couldn’t be found.");
}

async function fetchArticle(title, language, allowSearch = true, { signal } = {}) {
  const lang = safeLanguage(language);
  const key = encodeURIComponent(title.trim().replaceAll(" ", "_"));
  const origin = `https://${lang}.wikipedia.org`;
  const htmlUrl = `${origin}/w/rest.php/v1/page/${key}/html`;
  const summaryUrl = `${origin}/api/rest_v1/page/summary/${key}`;

  const [htmlResponse, summaryResponse] = await Promise.all([
    fetchWithTimeout(htmlUrl, { headers: { Accept: "text/html" }, signal }),
    fetchWithTimeout(summaryUrl, { headers: { Accept: "application/json" }, signal }).catch((error) => {
      if (isAbortError(error)) throw error;
      return null;
    }),
  ]);

  if (!htmlResponse.ok) {
    if (htmlResponse.status === 404 && allowSearch) {
      const searchUrl = `${origin}/w/rest.php/v1/search/title?q=${encodeURIComponent(title)}&limit=1`;
      const searchResponse = await fetchWithTimeout(searchUrl, { signal });
      if (searchResponse.ok) {
        const searchData = await searchResponse.json();
        const result = searchData.pages?.[0];
        if (result?.key || result?.title) {
          return fetchArticle(result.key || result.title, lang, false, { signal });
        }
      }
    }
    throw new Error(htmlResponse.status === 404 ? "I couldn’t find that Wikipedia article." : "Wikipedia didn’t respond. Try again in a moment.");
  }

  const html = await htmlResponse.text();
  const summary = summaryResponse?.ok ? await summaryResponse.json() : null;
  const blocks = (await loadArticleBlocks()).extractArticleBlocks(html);

  if (!blocks.length) throw new Error("That page doesn’t contain a readable article.");

  const resolvedTitle = summary?.title || title.replaceAll("_", " ");
  return {
    key: `wikipedia:${lang}:${resolvedTitle}`,
    kind: "article",
    lang,
    title: resolvedTitle,
    author: "Wikipedia contributors",
    description: cleanText(summary?.description || "A clean listening edition from Wikipedia"),
    image: articleImageFromSummary(summary),
    source: "wikipedia",
    sourceLabel: "Wikipedia",
    sourceUrl: summary?.content_urls?.desktop?.page || `${origin}/wiki/${encodeURIComponent(resolvedTitle.replaceAll(" ", "_"))}`,
    catalogItem: null,
    blocks,
  };
}

function webSourceLabel(sourceUrl, siteName = "") {
  const namedSource = cleanText(siteName);
  if (namedSource) return conciseText(namedSource, 64);
  try {
    return new URL(sourceUrl).hostname.replace(/^www\./i, "");
  } catch {
    return "Web article";
  }
}

class ArticleImportError extends Error {
  constructor(message, code = "unavailable", { doi = "" } = {}) {
    super(message);
    this.name = "ArticleImportError";
    this.code = code;
    this.doi = doi;
  }
}

function webArticleError(status) {
  if (status === 400) return new ArticleImportError("Use a public article URL without a login or private network address.", "invalid");
  if (status === 403) return new ArticleImportError("That page did not allow Hear to retrieve its article text.", "access-denied");
  if (status === 404) return new ArticleImportError("That article is no longer available at its original address.", "missing");
  if (status === 413) return new ArticleImportError("That page is over the 3 MB article import limit.", "too-large");
  if (status === 415) return new ArticleImportError("That link does not point to an HTML article. Download a PDF copy and import it instead.", "non-html");
  return new ArticleImportError("That publisher could not make the article available. Try again or use another public link.", "unavailable");
}

async function fetchWebArticle(sourceUrl, { signal, onStatus } = {}) {
  const requestUrl = `/article?url=${encodeURIComponent(sourceUrl)}`;
  onStatus?.(`Fetching ${new URL(sourceUrl).hostname}`);
  const response = await fetchWithTimeout(requestUrl, { headers: { Accept: "text/plain" }, signal });
  if (!response.ok) throw webArticleError(response.status);

  const html = await response.text();
  let resolvedUrl = sourceUrl;
  try {
    resolvedUrl = decodeURIComponent(response.headers.get("x-hear-source-url") || "") || sourceUrl;
  } catch {
    resolvedUrl = sourceUrl;
  }
  resolvedUrl = normalizePublicArticleUrl(resolvedUrl) || sourceUrl;
  onStatus?.("Finding the article and removing page clutter");
  return articleFromHtml(html, resolvedUrl);
}

// Also used offline, for web pages shared to Hear as saved files.
async function articleFromHtml(html, resolvedUrl = "") {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const docLanguage = doc.documentElement.lang || "en";
  const doi = normalizeDoi(doc.querySelector(
    'meta[name="citation_doi" i], meta[name="dc.identifier" i], meta[name="doi" i]',
  )?.content) || doiFromArticleUrl(resolvedUrl);
  doc.querySelectorAll("script, style, template, noscript, iframe, object, embed").forEach((element) => element.remove());
  if (resolvedUrl) {
    const base = doc.createElement("base");
    base.href = resolvedUrl;
    doc.head.prepend(base);
  }

  let readable;
  try {
    const { Readability } = await import("@mozilla/readability");
    readable = new Readability(doc, { maxElemsToParse: 30_000, charThreshold: 180 }).parse();
  } catch {
    throw new ArticleImportError("That page is too complex to turn into a clean article.", "unreadable", { doi });
  }
  if (!readable?.content || !readable.title) {
    throw new ArticleImportError(
      "No readable article was found. Try the publisher’s print view or a direct article link.",
      "unreadable",
      { doi },
    );
  }

  const blocks = (await loadArticleBlocks()).extractArticleBlocks(readable.content);
  const readableWords = blocks.reduce((count, block) => count + (block.type.startsWith("h") ? 0 : wordCount(block.text)), 0);
  const accessWallPattern = /(?:purchase|buy|rent) (?:this )?(?:article|paper)|institutional access|subscribe to (?:read|access|continue)|(?:sign|log) in (?:through|with|to) (?:your )?(?:institution|access)|get full access|check access|preview of subscription content/i;
  const appearsAccessLimited = doi && readableWords < 1_200 && accessWallPattern.test(readable.textContent || "");
  if (readableWords < 40 || appearsAccessLimited) {
    throw new ArticleImportError(
      appearsAccessLimited
        ? "The page appears to contain an abstract or access notice instead of the full paper."
        : "The page did not include enough readable article text. It may require a login or JavaScript.",
      "limited",
      { doi },
    );
  }

  const sourceLabel = resolvedUrl ? webSourceLabel(resolvedUrl, readable.siteName) : cleanText(readable.siteName) || "Saved page";
  const byline = cleanText(readable.byline || "").replace(/^by\s+/i, "");
  const language = String(readable.lang || docLanguage || "en").trim().replaceAll("_", "-") || "en";
  return {
    key: resolvedUrl ? `web:${resolvedUrl}` : `page:${cleanText(readable.title)}:${readableWords}`,
    kind: "article",
    lang: language,
    title: cleanText(readable.title),
    author: byline || sourceLabel,
    description: conciseText(readable.excerpt, 320) || `A clean listening edition from ${sourceLabel}.`,
    image: "",
    source: resolvedUrl ? "web" : "local",
    sourceLabel,
    sourceUrl: resolvedUrl,
    catalogItem: null,
    blocks,
  };
}

function createSpeechChunks(article) {
  const chunks = [];
  let cumulativeWords = 0;

  const addChunk = (text, block, extra = {}) => {
    const count = wordCount(text);
    chunks.push({
      text,
      blockId: block?.id || null,
      section: block?.section || "Opening",
      sectionId: block?.sectionId || "introduction",
      startWord: cumulativeWords,
      wordCount: count,
      ...extra,
    });
    cumulativeWords += count;
  };

  addChunk(article.title, null, { kind: "title" });
  for (const block of article.blocks) {
    if (block.type === "h2" || block.type === "h3") {
      addChunk(`${block.text}.`, block, { kind: "heading" });
      continue;
    }
    // Respect explicit line breaks (verse/poetry) preserved by library.js — each line becomes its own chunk sequence
    let textCursor = 0;
    const linePieces = block.text.includes("\n") ? block.text.split(/\n+/).map((part) => part.trim()).filter(Boolean) : [block.text];
    for (let pieceIndex = 0; pieceIndex < linePieces.length; pieceIndex += 1) {
      let piece = linePieces[pieceIndex];
      const isLineBreakPiece = pieceIndex > 0;
      // Ensure a pause between verse lines that lack terminal punctuation — period gives a sentence-level break instead of same-breath comma
      if (pieceIndex < linePieces.length - 1 && !/[.!?;:,…—]$/.test(piece)) {
        piece = `${piece} .`;
      }
      const sentences = segmentNarrationSentences(piece, article.lang);
      for (let s = 0; s < sentences.length; s += 1) {
        const isFirstSentenceOfPiece = s === 0;
        // Where this sentence is on the page, for the sentence highlight.
        const range = locateSentence(block.text, sentences[s], textCursor);
        if (range) textCursor = range.end;
        addChunk(sentences[s], block, {
          ...(isLineBreakPiece && isFirstSentenceOfPiece ? { lineBreak: true } : {}),
          ...(range ? { textStart: range.start, textEnd: range.end } : {}),
        });
      }
    }
  }

  return chunks;
}

function rebuildNeuralSegments(word = state.chunks[state.currentIndex]?.startWord || 0) {
  const kitten = state.backendPreference === "kitten";
  state.neuralSegments = createNeuralSegments(state.chunks, {
    // Kitten runs sentences together when given several at once.
    mergeShort: !kitten,
    pauses: kitten ? KITTEN_PAUSES_MS : PAUSES_MS,
  });
  neuralPlayer.load(state.neuralSegments, word);
}

function showArtworkFallback(article) {
  elements.articleImage.removeAttribute("src");
  elements.imageWrap.hidden = true;
  elements.miniCoverImage.removeAttribute("src");
  elements.miniCoverImage.hidden = true;
  $("span", elements.miniCover).hidden = false;
  $("span", elements.miniCover).textContent = article.title[0]?.toUpperCase() || "W";
}

function renderArticleArtwork(article) {
  showArtworkFallback(article);
  const source = displayImageSource(article);
  if (!source) return;
  try {
    elements.articleImage.src = source;
    elements.articleImage.alt = article.kind === "book" ? `Cover of ${article.title}` : `Lead image for ${article.title}`;
    elements.imageCaption.textContent = article.kind === "book"
      ? `Cover from ${article.sourceLabel}`
      : article.source === "wikipedia" ? `Image from ${article.lang}.wikipedia.org` : `Image from ${article.sourceLabel}`;
    elements.imageWrap.hidden = false;
    elements.miniCoverImage.src = source;
    elements.miniCoverImage.hidden = false;
    $("span", elements.miniCover).hidden = true;
    updateMediaMetadata();
  } catch (error) {
    if (!isAbortError(error)) showArtworkFallback(article);
  }
}

function renderArticle(article) {
  elements.reader.dataset.kind = article.kind;
  elements.articleTitle.textContent = article.title;
  elements.articleDescription.textContent = article.kind === "book" && article.author && article.author !== article.sourceLabel
    ? `${article.author}. ${conciseText(article.description)}`
    : article.description;
  elements.articleKicker.textContent = article.kind === "book"
    ? `${article.sourceLabel} · listening edition`
    : article.source === "wikipedia"
      ? `From ${article.lang}.wikipedia.org`
      : article.source === "local"
        ? `${article.sourceLabel === "My PDF" ? "Private PDF" : article.sourceLabel} · on this device`
        : `From ${article.sourceLabel}${article.provenanceLabel ? ` · via ${article.provenanceLabel}` : ""}`;
  elements.sourceLink.hidden = !article.sourceUrl;
  elements.sourceLink.href = article.sourceUrl || "#";
  elements.sourceLink.textContent = article.source === "collection"
    ? `Open in ${article.sourceLabel} ↗`
    : article.kind === "book"
      ? `Edition at ${article.sourceLabel} ↗`
      : article.provenanceLabel ? `Copy at ${article.provenanceLabel} ↗` : "Original article ↗";
  elements.originalSourceLink.hidden = !article.originalSourceUrl;
  elements.originalSourceLink.href = article.originalSourceUrl || "#";
  elements.originalSourceLink.textContent = "Original page ↗";
  elements.nowTitle.textContent = article.title;
  elements.outlineLabel.textContent = article.kind === "book" ? "Chapters" : "In this article";
  elements.endLabel.textContent = article.kind === "book" ? "End of the book." : "That’s the clean version.";
  elements.readingNoteText.textContent = article.format === "pdf"
    ? "Selectable text was extracted from this PDF on your device. Citations, tables, and references have been left out where detected."
    : article.kind === "book"
      ? "Footnotes, endnotes, navigation, and decorative matter have been left out of narration."
      : "Footnotes, citation numbers, tables, and references have been removed from narration.";

  const count = state.chunks.at(-1)?.startWord + state.chunks.at(-1)?.wordCount || 0;
  elements.durationLabel.textContent = `${listeningTime(count)} listen`;
  elements.wordCountLabel.textContent = `${count.toLocaleString()} words`;
  elements.totalTime.textContent = formatTime((count / WORDS_PER_MINUTE / state.rate) * 60);

  renderArticleArtwork(article);

  elements.articleCopy.replaceChildren();
  let currentList = null;
  for (const block of article.blocks) {
    let node;
    if (block.type === "li") {
      if (!currentList) {
        currentList = document.createElement("ul");
        elements.articleCopy.append(currentList);
      }
      node = document.createElement("li");
      currentList.append(node);
    } else {
      currentList = null;
      node = document.createElement(block.type);
      elements.articleCopy.append(node);
    }
    node.id = block.id;
    node.textContent = block.text;
  }

  elements.outlineNav.replaceChildren();
  const introTarget = article.kind === "article" && article.blocks.find((block) => block.type === "p" || block.type === "li");
  if (introTarget) addOutlineLink("Introduction", introTarget.id, "introduction");
  for (const block of article.blocks.filter((item) => item.type === "h2")) {
    addOutlineLink(block.text, block.id, block.sectionId);
  }
  renderChapters(article);
}

function renderChapters(article) {
  const seen = new Set();
  const chapters = [];
  for (const chunk of state.chunks) {
    if (!chunk.sectionId || seen.has(chunk.sectionId)) continue;
    if (article.kind === "article" && chunk.sectionId === "introduction") {
      seen.add(chunk.sectionId);
      chapters.push({ title: "Introduction", sectionId: chunk.sectionId, chunkIndex: state.chunks.indexOf(chunk), startWord: chunk.startWord });
      continue;
    }
    const heading = article.blocks.find((block) => block.type === "h2" && block.sectionId === chunk.sectionId);
    if (!heading) continue;
    seen.add(chunk.sectionId);
    chapters.push({ title: heading.text, sectionId: chunk.sectionId, chunkIndex: state.chunks.indexOf(chunk), startWord: chunk.startWord });
  }
  chapters.forEach((chapter, index) => {
    const endWord = chapters[index + 1]?.startWord ?? totalWords();
    chapter.wordCount = Math.max(1, endWord - chapter.startWord);
  });
  state.chapters = chapters;
  elements.chaptersButton.hidden = chapters.length < 2;
  elements.chaptersSheetTitle.textContent = article.kind === "book" ? "Choose a chapter" : "Choose a section";
  elements.chapterList.replaceChildren();
  chapters.forEach((chapter, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.sectionId = chapter.sectionId;
    const number = document.createElement("span");
    number.textContent = String(index + 1).padStart(2, "0");
    const title = document.createElement("strong");
    title.textContent = chapter.title;
    const duration = document.createElement("small");
    duration.textContent = listeningTime(chapter.wordCount);
    button.append(number, title, duration);
    button.addEventListener("click", () => {
      const wasPlaying = state.playback === "playing";
      seekToIndex(chapter.chunkIndex, wasPlaying, chapter.startWord);
      document.getElementById(chapter.sectionId)?.scrollIntoView({ behavior: "smooth", block: "start" });
      elements.chaptersSheet.close();
      if (!wasPlaying) showToast(`Ready at ${chapter.title}`);
    });
    elements.chapterList.append(button);
  });
}

function addOutlineLink(label, targetId, sectionId) {
  const link = document.createElement("a");
  link.href = `#${targetId}`;
  link.textContent = label;
  link.dataset.sectionId = sectionId;
  elements.outlineNav.append(link);
}

function totalWords() {
  const last = state.chunks.at(-1);
  return last ? last.startWord + last.wordCount : 1;
}

function chunkIndexForWord(targetWord) {
  let low = 0;
  let high = Math.max(0, state.chunks.length - 1);

  while (low < high) {
    const mid = Math.floor((low + high + 1) / 2);
    if (state.chunks[mid].startWord <= targetWord) low = mid;
    else high = mid - 1;
  }

  return low;
}

function currentWordPosition() {
  if (state.engine === "neural" && state.neuralSegments.length) {
    return Math.min(totalWords(), neuralPlayer.positionWord());
  }
  const chunk = state.chunks[state.currentIndex];
  if (!chunk) return totalWords();
  return Math.min(totalWords(), chunk.startWord + state.boundaryWords);
}

function naturalVoiceAvailable() {
  return state.article?.lang?.toLowerCase().startsWith("en");
}

function selectedModelChoiceId() {
  if (state.backendPreference === "system") return "system";
  if (state.backendPreference === "kitten") return `kitten:${state.kittenModel}`;
  const dtype = state.kokoroDevice === "webgpu" ? "fp32" : state.kokoroDtype;
  return `kokoro:${state.kokoroDevice}:${dtype}`;
}

// Which model weights are already in CacheStorage, as "repo/path.onnx".
async function refreshSavedModels() {
  const saved = new Set();
  if (typeof caches !== "undefined") {
    for (const name of ["kitten-cache", "kitten2-cache", "transformers-cache"]) {
      try {
        const cache = await caches.open(name);
        for (const request of await cache.keys()) {
          const match = request.url.match(/huggingface\.co\/([^/]+\/[^/]+)\/resolve\/[^/]+\/(.+\.onnx)$/);
          if (match) saved.add(`${match[1]}/${match[2]}`);
        }
      } catch {}
    }
  }
  state.savedModels = saved;
  updateEngineUI();
}

function isModelSaved(choice) {
  if (!choice || choice.engine === "system") return false;
  if (choice.engine === "kitten") return [...state.savedModels].some((key) => key.startsWith(`${choice.model}/`));
  const file = choice.device === "webgpu" ? KOKORO_MODEL_FILES.fp32 : KOKORO_MODEL_FILES[choice.dtype];
  return state.savedModels.has(`${KOKORO_MODEL}/${file}`);
}

// Choosing an engine keeps the variant last used with it.
function engineChoiceId(engineId) {
  if (engineId === "kitten") return `kitten:${state.kittenModel}`;
  if (engineId === "kokoro") return `kokoro:${state.kokoroDevice}:${state.kokoroDevice === "webgpu" ? "fp32" : state.kokoroDtype}`;
  return "system";
}

function renderOption(button, { name, detail }) {
  const marker = document.createElement("span");
  marker.className = "option-marker";
  marker.setAttribute("aria-hidden", "true");
  const copy = document.createElement("span");
  copy.className = "option-copy";
  const title = document.createElement("strong");
  title.textContent = name;
  const description = document.createElement("small");
  description.textContent = detail;
  copy.append(title, description);
  const facts = document.createElement("span");
  facts.className = "option-facts";
  const size = document.createElement("strong");
  size.className = "option-size";
  const meta = document.createElement("small");
  meta.className = "option-meta";
  facts.append(size, meta);
  button.append(marker, copy, facts);
}

function renderModelChoices() {
  if (!elements.engineOptions.childElementCount) {
    for (const engine of SPEECH_ENGINES) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "option";
      button.dataset.engine = engine.id;
      button.setAttribute("role", "radio");
      button.setAttribute("aria-checked", "false");
      renderOption(button, engine);
      elements.engineOptions.append(button);
    }
  }
  if (!elements.modelOptions.childElementCount) {
    for (const choice of SPEECH_MODEL_CHOICES) {
      if (choice.engine === "system") continue;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "option";
      button.dataset.modelChoice = choice.id;
      button.dataset.engine = choice.engine;
      button.setAttribute("role", "radio");
      button.setAttribute("aria-checked", "false");
      renderOption(button, choice);
      $(".option-size", button).textContent = `≈ ${formatMegabytes(choice.sizeMb)}`;
      elements.modelOptions.append(button);
    }
  }
}

function runtimeLabel(choice) {
  return `${choice.dtype} · ${choice.device === "webgpu" ? "WebGPU" : "WASM"}`;
}

function activeModelLabel(choice) {
  if (choice.engine === "system") return "System voice · instant · no download";
  let label;
  if (state.activeBackendId === "kitten-wasm" || state.activeBackendId === "kitten2-wasm") label = `${state.kittenModel} · ${state.kittenDtype} · WASM`;
  else if (state.activeBackendId === "kokoro-webgpu") label = `${KOKORO_MODEL} · fp32 · WebGPU`;
  else if (state.activeBackendId === "kokoro-wasm") {
    label = `${KOKORO_MODEL} · ${state.kokoroDtype} · WASM${state.kokoroDevice === "webgpu" ? " (WebGPU unavailable)" : ""}`;
  } else label = `${choice.repository} · ${runtimeLabel(choice)}`;
  return `${label} · ${state.neuralReady && state.activeBackendId ? "loaded" : "loads when you press play"}`;
}

// The voice list follows the Kitten model: each Kitten 2 size has its own
// described voices (Pico 4, Nano 10, Mini 11).
function renderKittenVoices() {
  const select = elements.kittenVoiceSelect;
  const model = state.kittenModel;
  const voices = kittenVoicesFor(model);
  if (select.dataset.model !== model) {
    select.dataset.model = model;
    const options = isKitten2(model)
      ? voices.map((name) => [name, `${name} · ${(KITTEN2_VOICES[name] || "").toLowerCase()}`])
      : KITTEN_VOICES.map((name, index) => [name, `${name} · ${index % 2 ? "male" : "female"}`]);
    select.replaceChildren(...options.map(([value, label]) => new Option(label, value)));
  }
  const size = SPEECH_MODEL_CHOICES.find((choice) => choice.id === `kitten:${model}`)?.name || "This Kitten";
  elements.kittenVoiceTraits.textContent = isKitten2(model)
    ? `${KITTEN2_VOICES[state.kittenVoice] || ""}. ${size} has ${voices.length} English voices.`
    : `Kitten includes ${voices.length} voices.`;
}

function updateEngineUI() {
  if (!naturalVoiceAvailable() && state.engine === "neural") {
    state.engine = "system";
    state.backendPreference = "system";
  }
  const isNeural = state.engine === "neural";
  const englishOnly = !naturalVoiceAvailable();
  renderModelChoices();
  const selected = SPEECH_MODEL_CHOICES.find((choice) => choice.id === selectedModelChoiceId()) || SPEECH_MODEL_CHOICES[0];

  for (const button of elements.engineOptions.querySelectorAll("[data-engine]")) {
    const engine = button.dataset.engine;
    const choice = SPEECH_MODEL_CHOICES.find((item) => item.id === engineChoiceId(engine));
    const loaded = state.neuralReady && state.activeBackendId?.startsWith(engine);
    const saved = isModelSaved(choice);
    button.setAttribute("aria-checked", String(engine === selected.engine));
    button.disabled = engine !== "system" && englishOnly;
    $(".option-size", button).textContent = engine === "system" ? "No download" : saved ? "Saved" : `≈ ${formatMegabytes(choice?.sizeMb)}`;
    $(".option-meta", button).textContent = engine === "system"
      ? "Instant"
      : englishOnly ? "English works only" : loaded ? "Loaded" : "On device";
  }
  for (const button of elements.modelOptions.querySelectorAll("[data-model-choice]")) {
    const choice = SPEECH_MODEL_CHOICES.find((item) => item.id === button.dataset.modelChoice);
    const webGpuUnavailable = choice.device === "webgpu" && !supportsWebGPU();
    button.hidden = choice.engine !== selected.engine;
    button.disabled = webGpuUnavailable || englishOnly;
    button.setAttribute("aria-checked", String(choice.id === selected.id));
    $(".option-size", button).textContent = isModelSaved(choice) ? "Saved" : `≈ ${formatMegabytes(choice.sizeMb)}`;
    $(".option-meta", button).textContent = webGpuUnavailable ? "Not available here" : runtimeLabel(choice);
  }
  elements.modelVariants.hidden = !isNeural;
  elements.modelVariantSummary.textContent = isNeural ? selected.name : "";
  // Exact active model: Hugging Face repository, precision, and device.
  elements.activeModelLabel.textContent = activeModelLabel(selected);
  elements.activeModelLabel.title = elements.activeModelLabel.textContent;

  const kitten = isNeural && selected.engine === "kitten";
  const kokoro = isNeural && selected.engine === "kokoro";
  elements.naturalVoiceRow.hidden = !kokoro;
  elements.kittenVoiceRow.hidden = !kitten;
  elements.systemVoiceRow.hidden = isNeural;
  renderKittenVoices();
  elements.kittenVoiceSelect.value = state.kittenVoice;
  elements.naturalVoiceSelect.value = state.neuralVoice;
  elements.voiceTraits.textContent = NATURAL_VOICES[state.neuralVoice]?.note || NATURAL_VOICES.af_heart.note;
  elements.safariVoiceTip.hidden = isNeural || !IS_SAFARI;

  const voiceName = kitten
    ? state.kittenVoice
    : kokoro
      ? NATURAL_VOICES[state.neuralVoice]?.name || "Heart"
      : state.selectedVoice?.name || "System voice";
  elements.voiceName.textContent = voiceName;
  elements.voiceType.textContent = kitten ? "Kitten" : kokoro ? "Kokoro" : "System voice";
  elements.voiceButton.setAttribute("aria-label", `Voice and speed: ${voiceName}, ${elements.voiceType.textContent}`);
  elements.engineDescription.textContent = englishOnly
    ? "Natural voices are available for English works. This one uses the system voice."
    : "Natural voices run entirely on this device and download only when you press play.";
  const details = getModelDownloadDetails({
    backend: state.backendPreference,
    kokoroDevice: state.kokoroDevice,
    kokoroDtype: state.kokoroDtype,
    kittenModel: state.kittenModel,
  });
  elements.voiceNote.textContent = !isNeural
    ? "System voices start instantly. Natural voices download only when you choose one and press play."
    : state.neuralReady
      ? `${details.engineName} is loaded and works offline.`
      : isModelSaved(selected)
        ? `${details.engineName} is saved on this device and starts without downloading.`
        : `The first play downloads about ${formatMegabytes(details.sizeMb)} once; after that it works offline.`;
}

async function updateNeuralDownloadSheet() {
  const details = getModelDownloadDetails({
    backend: state.backendPreference,
    kokoroDevice: state.kokoroDevice,
    kokoroDtype: state.kokoroDtype,
    kittenModel: state.kittenModel,
  });
  elements.neuralDownloadSize.textContent = `≈ ${details.sizeMb}`;
  elements.neuralDownloadUnit.textContent = "MB";
  const choice = SPEECH_MODEL_CHOICES.find((item) => item.id === selectedModelChoiceId());
  elements.neuralDownloadModel.textContent = `${details.engineName} · ${choice?.name || details.label}, saved in this browser after one download.`;
  elements.neuralDownloadModel.title = `${details.model} · ${details.label}`;
  elements.neuralDownloadStorage.textContent = "Checking available browser storage…";
  try {
    const estimate = await navigator.storage?.estimate?.();
    if (estimate?.quota !== undefined && estimate?.usage !== undefined) {
      elements.neuralDownloadStorage.textContent = `${formatBytes(Math.max(0, estimate.quota - estimate.usage))} of browser storage available.`;
    } else {
      elements.neuralDownloadStorage.textContent = "Your browser manages the model cache and may reclaim it when space is low.";
    }
  } catch {
    elements.neuralDownloadStorage.textContent = "Your browser manages the model cache and may reclaim it when space is low.";
  }
}

function engineLabel(backendId = state.activeBackendId) {
  const kind = backendId?.startsWith("kitten") || (!backendId && state.backendPreference === "kitten") ? "kitten" : "kokoro";
  if (kind === "kitten") {
    const variant = SPEECH_MODEL_CHOICES.find((choice) => choice.id === `kitten:${state.kittenModel}`);
    return `Kitten ${variant?.name || "Nano 0.8"}`;
  }
  const webgpu = backendId === "kokoro-webgpu" || (!backendId && state.kokoroDevice === "webgpu");
  return webgpu ? "Kokoro · WebGPU" : `Kokoro · ${state.kokoroDtype}`;
}

// Model downloads and warm-up show in the player (a thin progress rule and
// the status line) and in the voice sheet, never as a blocking overlay: the
// work stays readable while a voice downloads.
function setNeuralLoading(progress = null, detail = "", short = detail) {
  const bar = elements.playerProgress;
  bar.hidden = false;
  bar.dataset.indeterminate = String(progress === null);
  bar.style.setProperty("--progress", `${progress === null ? 0 : Math.min(100, Math.max(0, progress))}%`);
  elements.engineStatus.hidden = false;
  elements.engineStatus.textContent = detail;
  elements.nowSection.title = detail;
  if (state.engine === "neural" && state.playback === "buffering") setPlayerStatus(short, { announce: false });
}

function hideNeuralLoading() {
  elements.playerProgress.hidden = true;
  elements.engineStatus.hidden = true;
  elements.engineStatus.textContent = "";
  elements.nowSection.removeAttribute("title");
}

function setLoadingIsolation(active) {
  [elements.siteHeader, $("main"), elements.jumpToCurrent, elements.player, ...$$("dialog")].forEach((element) => {
    if (element) element.inert = active;
  });
  if (active) requestAnimationFrame(() => elements.loadingCancel.focus({ preventScroll: true }));
}

function hideLoading() {
  elements.loadingView.hidden = true;
  elements.loadingView.dataset.kind = "";
  setLoadingIsolation(false);
}

function ttsCallbacks() {
  return {
    onProgress(message) {
      const backend = message.backend || state.activeBackendId || state.backendPreference;
      const name = engineLabel(message.backend);
      const file = message.file || "";
      const pct = Number.isFinite(message.progress) ? Math.round(message.progress) : null;
      if (message.status === "ready") {
        setNeuralLoading(100, `${name} is ready · ${backend}`, `${name} is ready`);
        return;
      }
      if (message.status === "loading") {
        setNeuralLoading(null, `Preparing ${file || "the model"} for this device · ${backend}`, `Starting ${name}…`);
        return;
      }
      if (message.status === "starting" || !file) {
        setNeuralLoading(null, `Starting ${name} · ${backend}`, `Starting ${name}…`);
        return;
      }
      // Later downloads (a newly chosen Kokoro voice) arrive while the engine
      // is already running; clear the rule once they finish.
      if (state.neuralReady && pct !== null && pct >= 100) {
        hideNeuralLoading();
        return;
      }
      const cached = message.cached || message.status === "cached";
      const sizes = message.total > 0 ? ` · ${formatBytes(message.loaded)} of ${formatBytes(message.total)}` : "";
      setNeuralLoading(
        pct,
        `${cached ? "Loading saved" : "Downloading"} ${file}${sizes}${pct !== null ? ` · ${pct}%` : ""} · ${backend}`,
        cached ? `Loading ${name}…` : `Downloading ${name}${pct !== null ? ` · ${pct}%` : "…"}`,
      );
    },
    onReady(message) {
      state.neuralReady = true;
      localStorage.setItem(`${STORAGE_PREFIX}neural-ready`, "true");
      state.activeBackendId = message.backend || state.activeBackendId;
      console.info("[Hear TTS] runtime", {
        crossOriginIsolated: message.crossOriginIsolated,
        sharedArrayBuffer: message.sharedArrayBuffer,
        cores: message.cores,
        backend: message.backend,
        model: message.model,
        dtype: message.dtype,
        device: message.device,
      });
      hideNeuralLoading();
      refreshSavedModels();
      if (state.playback === "buffering") setPlayerStatus(`Preparing the first sentence · ${engineLabel()}`, { announce: false });
    },
    onGenerating(message) {
      if (state.engine !== "neural" || state.playback !== "buffering") return;
      const index = neuralPlayer.waiting?.index;
      const total = state.neuralSegments.length;
      const position = Number.isInteger(index) && total ? ` ${index + 1} of ${total}` : "";
      const action = message?.stage === "phonemize" ? "Reading" : message?.stage === "encoding" ? "Finishing" : "Generating";
      setPlayerStatus(`${action} passage${position} · ${engineLabel(message?.backend)}`, { announce: false });
    },
    onMetric(metric) {
      window.__hearwikiTtsMetrics ||= [];
      window.__hearwikiTtsMetrics.push(metric);
      window.__hearwikiTtsMetrics = window.__hearwikiTtsMetrics.slice(-100);
      console.info("[Hear TTS] generation", JSON.stringify(metric));
    },
    onFatal(error) {
      state.neuralReady = false;
      console.error("[Hear TTS] backend failure", error);
      hideNeuralLoading();
      updateEngineUI();
    },
  };
}

function webGpuProbeKey() {
  const identity = `${navigator.userAgent}|${navigator.platform}|${TTS_APP_VERSION}`;
  let hash = 2166136261;
  for (const character of identity) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return `${STORAGE_PREFIX}webgpu-probe:${(hash >>> 0).toString(16)}`;
}

function markInterruptedWebGpuProbe() {
  const key = webGpuProbeKey();
  if (localStorage.getItem(`${key}:pending`) === "true" && !localStorage.getItem(`${key}:result`)) {
    localStorage.setItem(`${key}:result`, JSON.stringify({ ok: false, reason: "interrupted", version: TTS_APP_VERSION }));
    localStorage.removeItem(`${key}:pending`);
  }
}

async function probeKokoroWebGpu() {
  const key = webGpuProbeKey();
  const cached = readStoredJson(`${key}:result`, null);
  if (cached) return cached;
  if (!("gpu" in navigator)) return { ok: false, reason: "unavailable" };
  localStorage.setItem(`${key}:pending`, "true");
  const candidate = new KokoroWebGPU(ttsCallbacks(), { dtype: state.kokoroDtype, voice: state.neuralVoice });
  try {
    setNeuralLoading(null, "Testing Kokoro on this graphics chip · kokoro-webgpu", "Testing WebGPU…");
    const rtf = await candidate.benchmark();
    const result = { ok: Number.isFinite(rtf), rtf, version: TTS_APP_VERSION };
    localStorage.setItem(`${key}:result`, JSON.stringify(result));
    if (result.ok) return { ...result, backend: candidate };
    await candidate.dispose();
    return result;
  } catch (error) {
    await candidate.dispose();
    const result = { ok: false, reason: error.message, version: TTS_APP_VERSION };
    localStorage.setItem(`${key}:result`, JSON.stringify(result));
    return result;
  } finally {
    localStorage.removeItem(`${key}:pending`);
  }
}

async function createSelectedBackend() {
  if (state.backendPreference === "kitten") {
    return isKitten2(state.kittenModel)
      ? new Kitten2Wasm(ttsCallbacks(), { model: state.kittenModel, dtype: state.kittenDtype, voice: state.kittenVoice })
      : new KittenWasm(ttsCallbacks(), { model: state.kittenModel, dtype: state.kittenDtype });
  }
  if (state.backendPreference === "kokoro") {
    const opts = { dtype: state.kokoroDtype, voice: state.neuralVoice };
    // Explicit device saved as hearwiki:kokoro-device (wasm/webgpu). WebGPU is
    // crash-prone on Android and iOS, so respect the explicit value and only
    // probe when the listener chose WebGPU – never benchmark automatically.
    if (state.kokoroDevice === "webgpu") {
      if (!supportsWebGPU()) {
        console.warn("[Hear TTS] WebGPU not supported, falling back to WASM");
        return new KokoroWasm(ttsCallbacks(), opts);
      }
      const probe = await probeKokoroWebGpu();
      if (probe.ok) return probe.backend || new KokoroWebGPU(ttsCallbacks(), opts);
      console.warn("[Hear TTS] Kokoro WebGPU probe failed – using WASM fallback");
      return new KokoroWasm(ttsCallbacks(), opts);
    }
    return new KokoroWasm(ttsCallbacks(), opts);
  }
  return null;
}

async function resetNeuralWorker(error = new Error("The local voice engine was reset.")) {
  state.neuralReady = false;
  const backend = state.ttsBackend;
  state.ttsBackend = null;
  state.activeBackendId = null;
  state.neuralWorkerPromise = null;
  await backend?.dispose();
  hideNeuralLoading();
  if (error.name !== "BackendRestartError") console.info("[Hear TTS] worker restart", error.message);
}

function fatalError(error) {
  error.fatal = error.name !== "BackendRestartError";
  return error;
}

async function ensureNeuralWorker() {
  if (state.ttsBackend) {
    const backend = state.ttsBackend;
    try {
      await backend.load();
      return backend;
    } catch (error) {
      if (state.ttsBackend === backend) {
        state.ttsBackend = null;
        state.activeBackendId = null;
        state.neuralReady = false;
      }
      backend.dispose();
      throw fatalError(error);
    }
  }
  if (state.neuralWorkerPromise) return state.neuralWorkerPromise;
  const pending = (async () => {
    setNeuralLoading(null, `Starting ${engineLabel(null)} · ${state.backendPreference}`, `Starting ${engineLabel(null)}…`);
    const backend = await createSelectedBackend();
    if (!backend) return null;
    state.ttsBackend = backend;
    state.activeBackendId = backend.id;
    try {
      await backend.load();
    } catch (error) {
      if (state.ttsBackend === backend) {
        state.ttsBackend = null;
        state.activeBackendId = null;
      }
      await backend.dispose();
      hideNeuralLoading();
      throw fatalError(error);
    }
    if (state.ttsBackend !== backend) {
      const error = new Error("The voice engine was restarted.");
      error.name = "BackendRestartError";
      throw error;
    }
    state.neuralReady = true;
    hideNeuralLoading();
    updateEngineUI();
    return backend;
  })();
  state.neuralWorkerPromise = pending;
  try {
    return await pending;
  } finally {
    if (state.neuralWorkerPromise === pending) state.neuralWorkerPromise = null;
  }
}

function selectedNeuralCacheConfig() {
  if (state.ttsBackend) {
    return {
      identity: state.ttsBackend.cacheIdentity,
      voice: state.ttsBackend.id.startsWith("kitten") ? state.kittenVoice : state.neuralVoice,
    };
  }
  if (state.backendPreference === "kitten") {
    return {
      identity: { model: `${state.kittenModel}@${isKitten2(state.kittenModel) ? KITTEN2_VERSION : "0.8"}`, dtype: state.kittenDtype },
      voice: state.kittenVoice,
    };
  }
  return {
    identity: {
      model: `${KOKORO_MODEL}@1.0`,
      dtype: state.kokoroDevice === "webgpu" ? "fp32" : state.kokoroDtype,
    },
    voice: state.neuralVoice,
  };
}

function neuralIdentity() {
  const { identity, voice } = selectedNeuralCacheConfig();
  return { model: identity.model, dtype: identity.dtype, voice };
}

// Adapters between the playback engine and Hear's workers and caches.
function createNeuralPlayer() {
  return new NeuralPlayer({
    audio: elements.mediaAudio,
    engine: {
      identity: neuralIdentity,
      ready: () => Boolean(state.ttsBackend && state.neuralReady),
      async synthesize(text, identity) {
        const backend = await ensureNeuralWorker();
        if (!backend) throw fatalError(new Error("The natural voice is unavailable in this browser."));
        try {
          const result = await backend.synthesize(text, { voice: identity.voice, speed: 1 });
          const actual = neuralIdentity();
          const same = actual.model === identity.model && actual.dtype === identity.dtype && actual.voice === identity.voice;
          return { ...result, identity: same ? identity : actual };
        } catch (error) {
          // A hung worker cannot be interrupted; start a fresh one for the retry.
          if (error.name === "TimeoutError") await resetNeuralWorker(error).catch(() => {});
          throw error;
        }
      },
    },
    cache: {
      key: (text, identity) => createAudioCacheKey({ text, model: identity.model, voice: identity.voice, speed: 1, dtype: identity.dtype }),
      async get(key) {
        const entry = await getCachedAudio(key);
        if (entry?.buffer) return entry.buffer;
        return entry?.blob ? entry.blob.arrayBuffer() : null;
      },
      put: (key, buffer, duration) => putCachedAudio({ key, blob: new Blob([buffer], { type: "audio/wav" }), duration }),
    },
    callbacks: {
      onState: handleNeuralState,
      onPosition: handleNeuralPosition,
      onEnded: finishPlayback,
      onError: handleNeuralError,
      onSkipped(index, error) {
        console.warn("[Hear TTS] skipped passage", index, error);
        showToast("Skipped a passage the voice couldn’t read.");
      },
    },
  });
}

function handleNeuralState(mode, detail = {}) {
  if (state.engine !== "neural" && detail.reason !== "preview") return;
  if (mode === "buffering") {
    setPlaybackState("buffering", detail.reason === "preview"
      ? "Preparing a preview…"
      : state.neuralReady ? `Preparing the next passage · ${engineLabel()}` : `Starting ${engineLabel(null)}…`);
    return;
  }
  if (mode === "playing") {
    setPlaybackState("playing");
    updateActiveBlock(state.chunks[state.currentIndex]);
    return;
  }
  if (mode === "paused") {
    setPlaybackState("paused");
    updateActiveBlock(state.chunks[state.currentIndex]);
    savePosition();
    return;
  }
  if (mode === "error") {
    hideNeuralLoading();
    setPlaybackState("error", "The voice stopped · press play to retry");
  }
}

function handleNeuralPosition(word) {
  if (state.engine !== "neural") return;
  const chunkIndex = chunkIndexForWord(word);
  if (chunkIndex !== state.currentIndex) {
    state.currentIndex = chunkIndex;
    updateActiveBlock(state.chunks[chunkIndex]);
  }
  updateProgress(word);
  if (sleepTimer.reached(word)) return;
  const now = Date.now();
  if (!state.lastAudioSave || now - state.lastAudioSave > 5000) {
    state.lastAudioSave = now;
    savePosition();
  }
}

function handleNeuralError(error) {
  if (error?.name === "NotAllowedError") {
    showToast("Tap play once more to start audio.");
    return;
  }
  if (error?.name === "TimeoutError") {
    showToast("The natural voice took too long. Press play to retry, or choose the system voice.");
    return;
  }
  const reason = error?.message ? `: ${error.message.slice(0, 120)}` : "";
  showToast(`The natural voice stopped${reason}`);
}

function enableAudioSession() {
  // Safari 17+: play as media (not ambient) so audio continues with the
  // ringer switch off and on the lock screen.
  try {
    if (navigator.audioSession && navigator.audioSession.type !== "playback") navigator.audioSession.type = "playback";
  } catch {}
}

function neuralConsentKey() {
  const details = getModelDownloadDetails({
    backend: state.backendPreference,
    kokoroDevice: state.kokoroDevice,
    kokoroDtype: state.kokoroDtype,
    kittenModel: state.kittenModel,
  });
  return `${STORAGE_PREFIX}model-consent:${state.backendPreference}:${details.model}:${details.label}`;
}

// Runs a natural-voice action straight away when the model is already
// allowed, otherwise asks first. Actions call play() synchronously so iOS
// treats them as part of the tap.
function requestNeuralAction(action, { keepSheet = false } = {}) {
  state.pendingNeuralAction = action;
  if (state.neuralReady || localStorage.getItem(neuralConsentKey()) === "true") {
    state.pendingNeuralAction = null;
    if (!keepSheet && elements.voiceSheet.open) elements.voiceSheet.close();
    enableAudioSession();
    action();
    return;
  }
  if (elements.voiceSheet.open) elements.voiceSheet.close();
  updateNeuralDownloadSheet();
  elements.neuralSheet.showModal();
}

function announcePlayerStatus(message, { force = false } = {}) {
  if (!elements.playerAnnouncement || !message || (!force && message === state.lastAnnouncement)) return;
  const now = Date.now();
  if (!force && now - state.lastAnnouncementAt < 5000) return;
  state.lastAnnouncement = message;
  state.lastAnnouncementAt = now;
  elements.playerAnnouncement.textContent = "";
  requestAnimationFrame(() => { elements.playerAnnouncement.textContent = message; });
}

function setPlayerStatus(detail = "", { announce = true } = {}) {
  const chunk = state.chunks[state.currentIndex];
  const section = chunk && chunk.kind !== "title" && chunk.sectionId !== "introduction" ? chunk.section : "";
  const defaultLabel = state.playback === "playing"
    ? section || "Listening"
    : state.playback === "paused"
      ? section ? `Paused · ${section}` : "Paused"
      : state.playback === "buffering"
        ? "Preparing the voice…"
        : state.playback === "ended"
          ? "Finished"
          : state.playback === "error"
            ? "Playback stopped · press play to retry"
            : "Ready to listen";
  const message = detail || defaultLabel;
  elements.nowSection.textContent = message;
  if (announce) announcePlayerStatus(message);
}

function setPlaybackState(nextState, detail = "") {
  const previousState = state.playback;
  // Time before this change belongs to the old state.
  sleepTimer.tick();
  state.playback = nextState;
  if (nextState === "ended") sleepTimer.clear();
  elements.player.dataset.state = nextState;
  elements.player.setAttribute("aria-busy", String(nextState === "buffering"));
  setPlayerStatus(detail, { announce: previousState === nextState });
  if (previousState !== nextState) announcePlayerStatus(elements.nowSection.textContent, { force: true });
  const playing = nextState === "playing";
  elements.playButton.setAttribute("aria-label", playing ? "Pause" : nextState === "buffering" ? "Cancel voice preparation" : "Play");
  const heroLabel = $("span:last-child", elements.heroPlay);
  heroLabel.textContent = playing
    ? "Pause listening"
    : nextState === "buffering"
      ? "Cancel preparation"
      : nextState === "paused"
        ? "Resume listening"
        : nextState === "error"
          ? "Retry listening"
        : "Start listening";
  if ("mediaSession" in navigator) {
    navigator.mediaSession.playbackState = playing || (nextState === "buffering" && state.engine === "neural")
      ? "playing"
      : nextState === "paused"
        ? "paused"
        : "none";
    elements.mediaAudio.dataset.mediaSessionPlaybackState = navigator.mediaSession.playbackState;
  }
  queueJumpToCurrentVisibility();
}

function applyVoiceToUtterance(utterance) {
  if (state.selectedVoice) utterance.voice = state.selectedVoice;
  utterance.lang = state.selectedVoice?.lang || state.article?.lang || "en-US";
  utterance.rate = state.rate;
  utterance.pitch = 1;
  utterance.volume = 1;
}

function applyMediaPlaybackRate() {
  neuralPlayer.setRate(state.rate);
}

function startSpeechAt(index) {
  if (!supportsSpeech || !state.chunks.length) {
    showToast("Speech playback isn’t available in this browser.");
    return;
  }

  const safeIndex = Math.min(Math.max(0, index), state.chunks.length - 1);
  state.runId += 1;
  const runId = state.runId;
  synth.cancel();
  if (synth.paused) synth.resume();
  state.currentIndex = safeIndex;
  state.boundaryWords = 0;
  setPlaybackState("playing");
  updateProgress();

  window.setTimeout(() => speakChunk(runId), 70);
}

function speakChunk(runId) {
  if (runId !== state.runId || state.playback !== "playing") return;
  const chunk = state.chunks[state.currentIndex];
  if (!chunk) {
    finishPlayback();
    return;
  }

  const utterance = new SpeechSynthesisUtterance(chunk.text);
  state.currentUtterance = utterance;
  applyVoiceToUtterance(utterance);

  utterance.onstart = () => {
    if (runId !== state.runId) return;
    updateActiveBlock(chunk);
    updateProgress();
  };

  utterance.onboundary = (event) => {
    if (runId !== state.runId || typeof event.charIndex !== "number") return;
    state.boundaryWords = Math.min(chunk.wordCount - 1, wordCount(chunk.text.slice(0, event.charIndex)));
    updateProgress();
  };

  utterance.onend = () => {
    if (runId !== state.runId || state.playback !== "playing") return;
    state.currentIndex += 1;
    state.boundaryWords = 0;
    savePosition();
    if (state.currentIndex >= state.chunks.length) {
      finishPlayback();
    } else if (!sleepTimer.reached(state.chunks[state.currentIndex].startWord)) {
      speakChunk(runId);
    }
  };

  utterance.onerror = (event) => {
    if (runId !== state.runId || event.error === "canceled" || event.error === "interrupted") return;
    setPlaybackState("error", "System voice stopped · press play to retry");
    showToast("The voice paused unexpectedly. Press play to continue.");
  };

  synth.speak(utterance);
}

function finishPlayback() {
  state.currentIndex = Math.max(0, state.chunks.length - 1);
  state.boundaryWords = state.chunks.at(-1)?.wordCount || 0;
  state.currentUtterance = null;
  setPlaybackState("ended");
  updateProgress();
  savePosition();
}

function togglePlayback() {
  if (!state.article) return;

  if (state.engine === "neural") {
    if (state.playback === "playing" || state.playback === "buffering") {
      // Cancelling during a model download stops the download too.
      const downloading = state.playback === "buffering" && !state.neuralReady;
      neuralPlayer.pause();
      savePosition();
      if (downloading) resetNeuralWorker(new Error("Voice preparation cancelled.")).catch(() => {});
      return;
    }
    requestNeuralAction(() => neuralPlayer.play());
    return;
  }

  if (state.playback === "playing") {
    synth.pause();
    setPlaybackState("paused");
    savePosition();
    return;
  }

  if (state.playback === "paused" && synth.paused && state.currentUtterance) {
    synth.resume();
    setPlaybackState("playing");
    return;
  }

  if (state.playback === "ended") state.currentIndex = 0;
  startSpeechAt(state.currentIndex);
}

function stopSpeech(nextState = "idle") {
  state.runId += 1;
  if (supportsSpeech) {
    synth.cancel();
    if (synth.paused) synth.resume();
  }
  neuralPlayer.stop();
  state.currentUtterance = null;
  setPlaybackState(nextState);
}

function seekToIndex(index, preservePlaying = true, targetWord = null) {
  const wasPlaying = state.playback === "playing";
  state.currentIndex = Math.min(Math.max(0, index), Math.max(0, state.chunks.length - 1));
  state.boundaryWords = 0;
  if (state.engine === "neural") {
    const word = targetWord ?? state.chunks[state.currentIndex]?.startWord ?? 0;
    const play = (wasPlaying || state.playback === "buffering") && preservePlaying;
    neuralPlayer.seekToWord(word, { play });
    if (!play && state.playback !== "idle") setPlaybackState("paused");
    updateActiveBlock(state.chunks[state.currentIndex]);
    updateProgress(word);
    retargetSleepTimer(word);
    savePosition();
    return;
  }
  retargetSleepTimer(state.chunks[state.currentIndex]?.startWord);
  if (wasPlaying && preservePlaying) {
    startSpeechAt(state.currentIndex);
  } else {
    stopSpeech(state.playback === "idle" ? "idle" : "paused");
    updateActiveBlock(state.chunks[state.currentIndex]);
    updateProgress();
  }
  savePosition();
}

function skipSeconds(seconds) {
  if (!state.chunks.length) return;
  if (state.engine === "neural") {
    neuralPlayer.skip(seconds);
    const word = neuralPlayer.positionWord();
    state.currentIndex = chunkIndexForWord(word);
    updateActiveBlock(state.chunks[state.currentIndex]);
    updateProgress(word);
    retargetSleepTimer(word);
    savePosition();
    return;
  }
  const deltaWords = (WORDS_PER_MINUTE / 60) * state.rate * seconds;
  const target = Math.min(totalWords() - 1, Math.max(0, currentWordPosition() + deltaWords));
  seekToIndex(chunkIndexForWord(target), true, target);
}

// ── Sleep timer ─────────────────────────────────────────────────────────────

function chapterEnd(word = currentWordPosition()) {
  const chapter = state.chapters.findLast((candidate) => candidate.startWord <= word) || state.chapters[0];
  return chapter ? chapter.startWord + chapter.wordCount : totalWords();
}

// "End of chapter" means the chapter being listened to, wherever that moves.
function retargetSleepTimer(word) {
  if (sleepTimer.mode === "chapter") sleepTimer.stopAtWord(chapterEnd(word));
}

function renderSleepTimer() {
  const label = sleepLabel(sleepTimer);
  if (elements.sleepLabel.textContent !== label) {
    elements.sleepLabel.textContent = label;
    elements.sleepLabel.hidden = !label;
    elements.sleepButton.dataset.active = String(Boolean(label));
    elements.sleepButton.setAttribute("aria-label", sleepTimer.mode === "chapter"
      ? "Sleep timer, stops at the end of the chapter"
      : label ? `Sleep timer, ${label} left` : "Sleep timer");
  }
  elements.sleepRunning.hidden = sleepTimer.mode === "off";
  if (!elements.sleepSheet.open) return;
  elements.sleepStatus.textContent = sleepTimer.mode === "chapter"
    ? "Stops at the end of this chapter"
    : `Stops in ${formatTime(Math.ceil(sleepTimer.remainingMs / 1000))}${state.playback === "playing" ? "" : ", counted while you listen"}`;
}

function openSleepSheet() {
  const chapter = $('[data-sleep="chapter"]', elements.sleepOptions);
  chapter.hidden = state.chapters.length < 2;
  chapter.textContent = state.article?.kind === "book" ? "End of chapter" : "End of section";
  elements.sleepSheet.showModal();
  renderSleepTimer();
}

function startSleepTimer(choice) {
  if (choice === "chapter") {
    sleepTimer.stopAtWord(chapterEnd());
    showToast(`Hear will stop at the end of this ${state.article?.kind === "book" ? "chapter" : "section"}.`);
  } else {
    sleepTimer.start(Number(choice));
    showToast(`Hear will stop after ${choice === "60" ? "an hour" : `${choice} minutes`} of listening.`);
  }
  elements.sleepSheet.close();
}

// The sentence being read is marked with the CSS Custom Highlight API, so the
// reader's markup stays one text node per paragraph. Without it, the
// paragraph marker alone shows the place.
const sentenceHighlight = typeof Highlight === "function" && globalThis.CSS?.highlights ? new Highlight() : null;
if (sentenceHighlight) CSS.highlights.set("hear-sentence", sentenceHighlight);

function sentenceRange(chunk, block) {
  const text = block?.firstChild;
  if (!sentenceHighlight || !Number.isInteger(chunk.textStart) || text?.nodeType !== Node.TEXT_NODE) return null;
  if (chunk.textEnd > text.length) return null;
  const range = document.createRange();
  range.setStart(text, chunk.textStart);
  range.setEnd(text, chunk.textEnd);
  return range;
}

function clearSentenceHighlight() {
  sentenceHighlight?.clear();
  state.activeChunk = null;
  state.activeRange = null;
  state.placePlayback = null;
}

// The area between the header and the player where the current place counts as visible.
function readingArea() {
  const headerBottom = Math.max(0, elements.siteHeader?.getBoundingClientRect().bottom || 0);
  const playerTop = elements.player.hidden ? window.innerHeight : elements.player.getBoundingClientRect().top;
  return { top: headerBottom + 12, bottom: Math.min(window.innerHeight, playerTop) - 12 };
}

function isOnScreen(rect, area = readingArea()) {
  return rect.bottom > area.top && rect.top < area.bottom;
}

function currentPlace() {
  return state.activeRange || (state.activeBlockId ? document.getElementById(state.activeBlockId) : null);
}

function centerOnScreen(target) {
  const rect = target.getBoundingClientRect();
  const area = readingArea();
  // A sentence or paragraph taller than the reading area keeps its start in view.
  const offset = rect.height > area.bottom - area.top
    ? rect.top - area.top - 24
    : rect.top + rect.height / 2 - (area.top + area.bottom) / 2;
  window.scrollBy({ top: offset, behavior: "smooth" });
}

function updateActiveBlock(chunk) {
  if (!chunk) return;
  if (state.playback !== "buffering" && state.playback !== "error") setPlayerStatus();

  const blockChanged = Boolean(chunk.blockId && chunk.blockId !== state.activeBlockId);
  // Pressing play brings the current place into view, as a new paragraph does.
  const started = state.playback === "playing" && state.placePlayback !== "playing";
  state.placePlayback = state.playback;
  if (chunk === state.activeChunk && !blockChanged && !started) {
    queueJumpToCurrentVisibility();
    return;
  }
  // Whether the listener was looking at the previous place, before it moves.
  const previous = currentPlace();
  const wasFollowing = previous ? isOnScreen(previous.getBoundingClientRect()) : false;

  if (blockChanged) {
    if (state.activeBlockId) document.getElementById(state.activeBlockId)?.classList.remove("is-speaking");
    document.getElementById(chunk.blockId)?.classList.add("is-speaking");
    state.activeBlockId = chunk.blockId;

    $$("a", elements.outlineNav).forEach((link) => {
      link.classList.toggle("active", link.dataset.sectionId === chunk.sectionId);
    });
    $$("button", elements.chapterList).forEach((button) => {
      button.classList.toggle("active", button.dataset.sectionId === chunk.sectionId);
    });
  }

  const block = chunk.blockId ? document.getElementById(chunk.blockId) : null;
  const range = chunk.kind ? null : sentenceRange(chunk, block);
  sentenceHighlight?.clear();
  if (range) sentenceHighlight.add(range);
  state.activeChunk = chunk;
  state.activeRange = range;

  // Follow by sentence, scrolling only when it leaves the reading area. Within
  // a paragraph, only if the listener was following along: someone who has
  // scrolled away to read elsewhere is brought back at the next paragraph, as before.
  const target = range || block;
  if (state.follow && target && state.playback === "playing" && (blockChanged || started || wasFollowing)) {
    const rect = target.getBoundingClientRect();
    if (rect.top < 100 || rect.bottom > window.innerHeight - 150) centerOnScreen(target);
  }
  queueJumpToCurrentVisibility();
}

function updateJumpToCurrentVisibility() {
  state.jumpVisibilityFrame = null;
  const place = currentPlace();
  const hasCurrentPassage = state.playback === "playing" || state.playback === "paused";
  if (!place || !hasCurrentPassage || elements.reader.hidden || state.jumpReturnTimer) {
    elements.jumpToCurrent.hidden = true;
    return;
  }
  elements.jumpToCurrent.hidden = isOnScreen(place.getBoundingClientRect());
}

function queueJumpToCurrentVisibility() {
  if (state.jumpVisibilityFrame !== null) return;
  state.jumpVisibilityFrame = requestAnimationFrame(updateJumpToCurrentVisibility);
}

function jumpToCurrentPassage() {
  const place = currentPlace();
  if (!place) return;
  elements.jumpToCurrent.hidden = true;
  window.clearTimeout(state.jumpReturnTimer);
  state.jumpReturnTimer = window.setTimeout(() => {
    state.jumpReturnTimer = null;
    queueJumpToCurrentVisibility();
  }, 700);
  centerOnScreen(place);
  announcePlayerStatus("Returned to the current passage.", { force: true });
}

// Seconds of audio per word at 1×: measured from generated speech when a
// natural voice is playing, otherwise a typical speaking pace.
function secondsPerWord() {
  return (state.engine === "neural" && neuralPlayer.secondsPerWord()) || 60 / WORDS_PER_MINUTE;
}

function updateProgress(previewWord = null) {
  const words = totalWords();
  const position = previewWord ?? currentWordPosition();
  const ratio = Math.min(1, Math.max(0, position / words));
  const value = Math.round(ratio * 1000);
  const pace = secondsPerWord();
  elements.seekRange.value = String(value);
  elements.seekRange.style.setProperty("--range-progress", `${ratio * 100}%`);
  elements.elapsedTime.textContent = formatTime((position * pace) / state.rate);
  elements.totalTime.textContent = formatTime((words * pace) / state.rate);
  updateMediaPosition(position);
}

function updateMediaPosition(positionWords = currentWordPosition()) {
  if (!("mediaSession" in navigator) || !state.article || state.playback === "idle") return;
  const pace = secondsPerWord();
  const duration = totalWords() * pace;
  const position = Math.min(duration - 0.01, Math.max(0, positionWords * pace));
  if (!Number.isFinite(duration) || duration <= 0) return;
  try {
    navigator.mediaSession.setPositionState({ duration, position, playbackRate: state.rate });
  } catch {
    // Position state is optional on older Safari versions.
  }
}

function savePosition() {
  if (!state.article) return;
  const progress = progressEntries();
  progress[state.article.key] = {
    key: state.article.key,
    index: state.currentIndex,
    word: Math.round(currentWordPosition()),
    totalWords: totalWords(),
    section: state.chunks[state.currentIndex]?.section || "Opening",
    updatedAt: Date.now(),
  };
  localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress));
  if (document.body.classList.contains("library-open")) updateContinueListening();
}

function restorePosition() {
  let saved = progressFor(state.article.key);
  if (!saved && state.article.kind === "article") {
    const legacy = readStoredJson(`${STORAGE_PREFIX}position`, null);
    if (legacy?.key === `${state.article.lang}:${state.article.title}`) saved = legacy;
  }
  if (saved && Number.isInteger(saved.index) && saved.index < state.chunks.length - 1) {
    const targetWord = Number.isFinite(saved.word) ? saved.word : state.chunks[saved.index]?.startWord;
    state.currentIndex = Math.max(0, chunkIndexForWord(targetWord || 0));
    setPlaybackState(state.currentIndex > 0 ? "paused" : "idle");
    updateActiveBlock(state.chunks[state.currentIndex]);
    return targetWord || 0;
  }
  return 0;
}

function voiceScore(voice, articleLanguage) {
  const name = `${voice.name} ${voice.voiceURI}`.toLowerCase();
  const voiceLang = voice.lang.toLowerCase();
  const target = safeLanguage(articleLanguage || "en");
  let score = voiceLang.startsWith(target) ? 100 : 0;
  if (/premium|enhanced|natural|neural/.test(name)) score += 45;
  if (/siri/.test(name)) score += 40;
  if (/ava|serena|daniel|samantha|karen|moira|rishi|veena|zoe|jamie/.test(name)) score += 25;
  if (voice.default) score += 12;
  if (voice.localService) score += 4;
  return score;
}

function loadVoices() {
  if (!supportsSpeech) {
    elements.voiceName.textContent = "Unavailable";
    return;
  }

  const voices = synth.getVoices();
  if (!voices.length) return;
  state.voices = voices.slice().sort((a, b) => {
    const scoreDifference = voiceScore(b, state.article?.lang) - voiceScore(a, state.article?.lang);
    return scoreDifference || a.name.localeCompare(b.name);
  });

  const savedVoice = localStorage.getItem(`${STORAGE_PREFIX}voice`);
  const currentlySelected = state.selectedVoice?.voiceURI;
  const targetLanguage = safeLanguage(state.article?.lang || "en");
  const matchesArticle = (voice) => voice?.lang.toLowerCase().startsWith(targetLanguage);
  const savedMatch = state.voices.find((voice) => voice.voiceURI === savedVoice);
  const currentMatch = state.voices.find((voice) => voice.voiceURI === currentlySelected);
  state.selectedVoice =
    (matchesArticle(savedMatch) ? savedMatch : null) ||
    (matchesArticle(currentMatch) ? currentMatch : null) ||
    state.voices.find(matchesArticle) ||
    savedMatch ||
    currentMatch ||
    state.voices[0];

  renderVoiceOptions();
}

function renderVoiceOptions() {
  const language = safeLanguage(state.article?.lang || "en");
  const matching = state.voices.filter((voice) => voice.lang.toLowerCase().startsWith(language));
  const other = state.voices.filter((voice) => !voice.lang.toLowerCase().startsWith(language));
  elements.voiceSelect.replaceChildren();

  const addGroup = (label, voices) => {
    if (!voices.length) return;
    const group = document.createElement("optgroup");
    group.label = label;
    for (const voice of voices) {
      const option = document.createElement("option");
      option.value = voice.voiceURI;
      option.textContent = `${voice.name} · ${voice.lang}`;
      option.selected = voice.voiceURI === state.selectedVoice?.voiceURI;
      group.append(option);
    }
    elements.voiceSelect.append(group);
  };

  addGroup(`Best match · ${language.toUpperCase()}`, matching);
  addGroup("Other installed voices", other);
  if (state.engine === "system") elements.voiceName.textContent = state.selectedVoice?.name || "System voice";
}

function setRate(nextRate, restartSpeech = true) {
  state.rate = Math.min(1.5, Math.max(0.7, Number(nextRate) || 1));
  localStorage.setItem(`${STORAGE_PREFIX}rate`, String(state.rate));
  const label = `${Number(state.rate.toFixed(2))}×`;
  elements.rateRange.value = String(state.rate);
  elements.rateRange.style.setProperty("--range-progress", `${((state.rate - 0.7) / 0.8) * 100}%`);
  elements.rateButton.textContent = label;
  elements.rateOutput.textContent = label;
  elements.rateDescription.textContent = state.rate < 0.9 ? "Unhurried" : state.rate > 1.2 ? "Brisk" : "Natural pace";

  if (state.article) {
    const count = totalWords();
    elements.durationLabel.textContent = `${Math.max(1, Math.round(count / (WORDS_PER_MINUTE * state.rate)))} min listen`;
    updateProgress();
    renderChapters(state.article);
  }

  applyMediaPlaybackRate();
  if (state.engine !== "neural" && restartSpeech && state.playback === "playing") {
    startSpeechAt(state.currentIndex);
  } else if (state.engine !== "neural" && restartSpeech && state.playback === "paused") {
    stopSpeech("paused");
  }
}

function activateWork(work, { historyMode = "push" } = {}) {
  // The voice engine stays loaded between works; only playback resets.
  stopSpeech("idle");
  if (sleepTimer.mode === "chapter") sleepTimer.clear();
  state.article = work;
  state.chunks = createSpeechChunks(work);
  const storedBackend = localStorage.getItem(`${STORAGE_PREFIX}tts-backend`);
  const persisted = storedBackend === "auto" ? "system" : storedBackend;
  state.backendPreference = work.lang.toLowerCase().startsWith("en") ? persisted || "system" : "system";
  state.engine = state.backendPreference === "system" ? "system" : "neural";
  state.currentIndex = 0;
  state.boundaryWords = 0;
  state.activeBlockId = null;
  clearSentenceHighlight();
  elements.jumpToCurrent.hidden = true;
  renderArticle(work);
  loadVoices();
  rebuildNeuralSegments(restorePosition());
  updateEngineUI();
  updateMediaMetadata();
  updateProgress();
  rememberWork(work);
  updateOfflineToggle(work);
  announcePlayerStatus(`${work.title} is ready to listen.`, { force: true });

  elements.player.hidden = false;
  document.body.classList.add("player-visible");
  elements.headerQuery.value = "";
  showReaderView();

  const method = historyMode === "replace" ? "replaceState" : historyMode === "push" ? "pushState" : null;
  if (method) history[method](routeStateForWork(work), "", routeForWork(work, location.pathname));

  if (state.currentIndex > 0) showToast(`Ready to resume ${work.title}`);
}

// fetch() rejects with a TypeError when the network is gone.
function isNetworkError(error) {
  return error?.name === "TypeError" && /fetch|network|load failed/i.test(error.message || "");
}

function isOfflineError(error) {
  return !navigator.onLine || isNetworkError(error);
}

// The reader says whether this work is saved on this device for offline
// listening (Hear saves every work it opens), and lets you keep or drop it.
async function updateOfflineToggle(work = state.article) {
  if (!work) return;
  const saved = Boolean(await getCachedWork(work.key).catch(() => null));
  if (state.article?.key !== work.key) return;
  elements.offlineToggle.hidden = false;
  elements.offlineToggle.dataset.saved = String(saved);
  elements.offlineToggleLabel.textContent = saved ? "Saved offline" : "Save offline";
  elements.offlineToggle.setAttribute("aria-label", saved
    ? "Saved offline: the text and your place are on this device. Remove the offline copy"
    : "Not saved offline. Save it on this device");
}

async function toggleOffline() {
  const work = state.article;
  if (!work) return;
  const saved = elements.offlineToggle.dataset.saved === "true";
  if (saved && work.source === "local") {
    showToast("Imported files live only on this device. Remove it from My library to delete it.");
    return;
  }
  try {
    if (saved) {
      await removeCachedWork(work.key);
      showToast("Removed the offline copy. It stays in your library and opens again when you’re online.");
    } else {
      await cacheWork(work);
      rememberWork(work);
      showToast("Saved offline. The text and your place stay on this device.");
    }
  } catch {
    showToast(saved ? "Couldn’t remove the offline copy." : "Couldn’t save offline. This device may be out of storage.");
  }
  updateOfflineToggle(work);
}

// The header says when Hear is offline; back online, the start page reloads
// what it couldn't fetch.
function updateConnectionState() {
  const offline = !navigator.onLine;
  elements.offlineStatus.hidden = !offline;
  if (offline || !state.catalogOffline) return;
  state.catalogOffline = false;
  if (state.discoveryMode === "books") loadCatalog();
  else loadToday();
}

let inboxPromise = null;
function shareInbox() {
  inboxPromise ||= import("./inbox.js").then(({ createInbox }) => createInbox({
    parseArticleInput,
    safeLanguage,
    getCachedWork,
    libraryEntries,
    activateWork,
    navigateToLibrary,
    hasWork: () => Boolean(state.article),
    openArticle: loadArticle,
    prepareArticle: async (rawInput) => {
      const parsed = parseArticleInput(rawInput);
      const article = parsed.type === "web"
        ? await fetchWebArticle(parsed.url)
        : await fetchArticle(parsed.title, parsed.lang, true);
      await cacheWork(article).catch(() => {});
      rememberWork(article);
      return article;
    },
    importDocument,
    articleFromHtml,
    openWork: async (work) => {
      await cacheWork(work).catch(() => {});
      activateWork(work);
    },
    rememberWork: async (work) => {
      await cacheWork(work).catch(() => {});
      rememberWork(work);
    },
    showToast,
    elements,
  }));
  return inboxPromise;
}

async function loadArticle(rawInput, {
  historyMode = "push",
  originalSourceUrl = "",
  provenanceLabel = "",
  queueOffline = true,
  viaShortcut = false,
} = {}) {
  let parsed;
  try {
    parsed = parseArticleInput(rawInput);
  } catch (error) {
    showToast(error.message);
    return null;
  }

  // Offline: open the copy already on this device, or keep the link in the
  // inbox until there's a connection.
  const openOffline = async () => (await shareInbox()).openOffline(rawInput, { historyMode, queue: queueOffline, viaShortcut });
  if (!navigator.onLine) return openOffline();

  // A link typed on the start page stays in its box; one that opened Hear
  // leaves the start page as it was.
  if (!elements.startView.hidden && historyMode === "push") {
    setDiscoveryMode("articles", { focus: false, refresh: false });
    elements.catalogQuery.value = rawInput.trim();
  }

  stopSpeech("idle");
  const detail = parsed.type === "web" ? "Fetching the public article" : "Removing citations and references";
  const { controller, requestId } = beginContentTask("Editing for your ears…", detail);

  try {
    const article = parsed.type === "web"
      ? await fetchWebArticle(parsed.url, {
        signal: controller.signal,
        onStatus: (message) => { if (requestId === state.contentRequestId) elements.loadingDetail.textContent = message; },
      })
      : await fetchArticle(parsed.title, parsed.lang, true, { signal: controller.signal });
    if (controller.signal.aborted || requestId !== state.contentRequestId) return;
    if (parsed.type === "web" && originalSourceUrl) {
      article.originalSourceUrl = normalizePublicArticleUrl(originalSourceUrl) || "";
      article.provenanceLabel = cleanText(provenanceLabel);
    }
    await cacheWork(article).catch(() => {});
    activateWork(article, { historyMode });
    return article;
  } catch (error) {
    if (isAbortError(error)) return null;
    if (isNetworkError(error)) {
      finishContentTask(controller, requestId);
      return openOffline();
    }
    const recoverableCodes = new Set(["access-denied", "missing", "non-html", "unavailable", "unreadable", "limited"]);
    if (
      parsed.type === "web"
      && !originalSourceUrl
      && error instanceof ArticleImportError
      && recoverableCodes.has(error.code)
    ) {
      elements.loadingDetail.textContent = "Checking public archives and open-access repositories";
      const recovery = await import("./recovery.js").catch(() => null);
      const alternatives = !recovery ? [] : await recovery.fetchRecoveryAlternatives(parsed.url, {
        doi: error.doi || doiFromArticleUrl(parsed.url),
        includeArchive: error.code === "missing" || error.code === "unavailable",
        signal: controller.signal,
      }).catch(() => []);
      if (controller.signal.aborted || requestId !== state.contentRequestId) return;
      if (alternatives.length) {
        recovery.showRecoveryOptions(alternatives, parsed.url, {
          sheet: elements.recoverySheet,
          description: elements.recoveryDescription,
          options: elements.recoveryOptions,
          openArticle: loadArticle,
        });
        return null;
      }
    }
    showToast(error.message || "I couldn’t prepare that article.");
    return null;
  } finally {
    finishContentTask(controller, requestId);
  }
}

function showToast(message, action = null) {
  elements.toast.replaceChildren(message);
  if (action) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = action.label;
    button.addEventListener("click", () => {
      elements.toast.classList.remove("show");
      action.run();
    });
    elements.toast.append(button);
  }
  elements.toast.classList.add("show");
  window.clearTimeout(state.toastTimer);
  state.toastTimer = window.setTimeout(() => elements.toast.classList.remove("show"), action ? 7000 : 3200);
}

function setBookmarklet() {
  const appBase = location.hostname === "localhost" || location.hostname === "127.0.0.1"
    ? "https://hear.satyam.lol/"
    : new URL(".", location.href).href.split("?")[0];
  const code = `javascript:location.href='${appBase}?url='+encodeURIComponent(location.href)`;
  elements.bookmarkletLink.href = code;
  elements.copyBookmarklet.dataset.code = code;
}

function updateMediaMetadata() {
  if (!("mediaSession" in navigator) || !("MediaMetadata" in window) || !state.article) return;
  const artworkSource = displayImageSource(state.article);
  let metadataArtworkSource = artworkSource;
  try {
    const artworkUrl = new URL(artworkSource, location.href);
    // Media Session does not expose a CORS mode for artwork. WebKit blocks
    // cross-origin artwork under COEP even though the visible <img> uses CORS.
    if (crossOriginIsolated && artworkUrl.origin !== location.origin) metadataArtworkSource = "";
  } catch {
    metadataArtworkSource = "";
  }
  const artwork = metadataArtworkSource
    ? [{ src: metadataArtworkSource }]
    : [];
  navigator.mediaSession.metadata = new MediaMetadata({
    title: state.article.title,
    artist: state.article.author || state.article.sourceLabel || "Hear",
    album: `${state.article.sourceLabel || "Hear"} · listening edition`,
    artwork,
  });
  elements.mediaAudio.dataset.mediaSessionTitle = navigator.mediaSession.metadata?.title || "";
}

function initMediaSession() {
  if (!("mediaSession" in navigator)) return;
  try {
    // Act on the requested state rather than toggling: after an interruption
    // iOS can send "play" while Hear still considers itself playing.
    const active = () => state.playback === "playing" || state.playback === "buffering";
    navigator.mediaSession.setActionHandler("play", () => { if (!active()) togglePlayback(); });
    navigator.mediaSession.setActionHandler("pause", () => { if (active()) togglePlayback(); });
    navigator.mediaSession.setActionHandler("seekbackward", (details) => skipSeconds(-(details.seekOffset || 15)));
    navigator.mediaSession.setActionHandler("seekforward", (details) => skipSeconds(details.seekOffset || 15));
    navigator.mediaSession.setActionHandler("seekto", (details) => {
      if (!Number.isFinite(details.seekTime)) return;
      const targetWord = Math.min(totalWords() - 1, Math.max(0, details.seekTime / secondsPerWord()));
      seekToIndex(chunkIndexForWord(targetWord), true, targetWord);
    });
    navigator.mediaSession.setActionHandler("stop", () => {
      stopSpeech("paused");
      state.currentIndex = 0;
      neuralPlayer.seekToWord(0, { play: false });
      updateProgress();
    });
  } catch {
    // Some Safari versions expose Media Session without every action.
  }
}

async function selectModelChoice(choiceId) {
  const choice = SPEECH_MODEL_CHOICES.find((item) => item.id === choiceId);
  if (!choice) return;
  if (choice.backend !== "system" && !naturalVoiceAvailable()) {
    showToast("Natural voice currently supports English works.");
    return;
  }
  if (choice.device === "webgpu" && !supportsWebGPU()) {
    showToast("WebGPU is not available in this browser.");
    return;
  }
  if (choice.device === "webgpu" && IS_ANDROID && !confirm("WebGPU is known to crash the stress harness on some Android devices. Continue with WebGPU?")) return;
  if (choice.id === selectedModelChoiceId()) return;

  const wasPlaying = state.playback === "playing" || state.playback === "buffering";
  const targetWord = currentWordPosition();
  const targetIndex = chunkIndexForWord(targetWord);
  stopSpeech(state.playback === "idle" ? "idle" : "paused");
  await resetNeuralWorker(new Error("Playback model changed."));
  state.backendPreference = choice.backend;
  state.engine = choice.backend === "system" ? "system" : "neural";
  localStorage.setItem(`${STORAGE_PREFIX}tts-backend`, choice.backend);
  if (choice.backend === "kitten") {
    state.kittenModel = choice.model;
    state.kittenDtype = choice.dtype;
    state.kittenVoice = storedKittenVoice(choice.model);
    localStorage.setItem(`${STORAGE_PREFIX}kitten-model`, choice.model);
    localStorage.setItem(`${STORAGE_PREFIX}kitten-dtype`, choice.dtype);
  } else if (choice.backend === "kokoro") {
    state.kokoroDevice = choice.device;
    state.kokoroDtype = choice.dtype;
    localStorage.setItem(`${STORAGE_PREFIX}kokoro-device`, choice.device);
    localStorage.setItem(`${STORAGE_PREFIX}kokoro-dtype`, choice.dtype);
  }
  state.currentIndex = targetIndex;
  rebuildNeuralSegments(targetWord);
  updateEngineUI();
  updateActiveBlock(state.chunks[targetIndex]);
  updateProgress(targetWord);

  if (wasPlaying) {
    if (state.engine === "neural") requestNeuralAction(() => neuralPlayer.play(), { keepSheet: true });
    else startSpeechAt(targetIndex);
  }
}

function previewSystemVoice() {
  if (!supportsSpeech) return;
  neuralPlayer.stop();
  const wasPlaying = state.playback === "playing";
  if (wasPlaying) {
    state.runId += 1;
    synth.cancel();
    setPlaybackState("paused");
  } else {
    synth.cancel();
  }
  if (synth.paused) synth.resume();
  const utterance = new SpeechSynthesisUtterance("A good book should sound as considered as it reads.");
  applyVoiceToUtterance(utterance);
  synth.speak(utterance);
}

function previewNaturalVoice() {
  requestNeuralAction(() => {
    state.runId += 1;
    if (supportsSpeech) synth.cancel();
    neuralPlayer.preview("A good book should sound as considered as it reads.");
  }, { keepSheet: true });
}

elements.brandLink.addEventListener("click", (event) => {
  event.preventDefault();
  navigateToLibrary();
});
elements.libraryButton.addEventListener("click", () => navigateToLibrary());
elements.savedButton.addEventListener("click", () => navigateToSaved());
$$("[data-open-library]").forEach((button) => button.addEventListener("click", () => navigateToSaved()));
elements.nowPlayingButton.addEventListener("click", () => {
  showReaderView();
  if (state.article) history.pushState(routeStateForWork(state.article), "", routeForWork(state.article, location.pathname));
});
elements.importButton.addEventListener("click", () => elements.documentInput.click());
elements.documentInput.addEventListener("change", () => importDocument(elements.documentInput.files?.[0]));
elements.chaptersButton.addEventListener("click", () => elements.chaptersSheet.showModal());

elements.catalogSearch.addEventListener("submit", (event) => {
  event.preventDefault();
  if (state.discoveryMode === "articles") {
    handleArticleInput(elements.catalogQuery.value);
    return;
  }
  state.catalogQuery = elements.catalogQuery.value;
  state.catalogTopic = "";
  $$('button[data-source]', elements.sourceSwitcher).forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.source === state.catalogSource));
  });
  $$('button[data-topic]', elements.catalogTopics).forEach((button) => button.setAttribute("aria-pressed", "false"));
  loadCatalog();
  elements.catalogTitle.scrollIntoView({ behavior: "smooth", block: "start" });
});

elements.searchModes.forEach((button) => {
  button.addEventListener("click", () => setDiscoveryMode(button.dataset.searchMode));
  button.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    setDiscoveryMode(button.dataset.searchMode === "books" ? "articles" : "books");
  });
});

$$('button[data-source]', elements.sourceSwitcher).forEach((button) => {
  button.addEventListener("click", () => {
    setDiscoveryMode("books", { focus: false, refresh: false });
    chooseCatalogSource(button.dataset.source);
  });
});

$$('button[data-topic]', elements.catalogTopics).forEach((button) => {
  button.addEventListener("click", () => {
    setDiscoveryMode("books", { focus: false, refresh: false });
    state.catalogQuery = "";
    state.catalogTopic = button.dataset.topic;
    elements.catalogQuery.value = "";
    $$('button[data-topic]', elements.catalogTopics).forEach((topic) => {
      topic.setAttribute("aria-pressed", String(topic === button));
    });
    $$('button[data-source]', elements.sourceSwitcher).forEach((source) => {
      source.setAttribute("aria-pressed", String(source.dataset.source === state.catalogSource));
    });
    loadCatalog();
  });
});

elements.loadMore.addEventListener("click", () => {
  state.catalogPage += 1;
  loadCatalog({ append: true });
});

elements.headerSearch.addEventListener("submit", (event) => {
  event.preventDefault();
  handleArticleInput(elements.headerQuery.value, { fromHeader: true });
});

$$('[data-article]').forEach((button) => {
  button.addEventListener("click", () => loadArticle(button.dataset.article));
});

elements.playButton.addEventListener("click", togglePlayback);
elements.heroPlay.addEventListener("click", togglePlayback);
elements.restartButton.addEventListener("click", () => {
  if (state.engine === "neural") requestNeuralAction(() => neuralPlayer.seekToWord(0, { play: true }));
  else startSpeechAt(0);
});
elements.backButton.addEventListener("click", () => skipSeconds(-15));
elements.forwardButton.addEventListener("click", () => skipSeconds(15));
elements.jumpToCurrent.addEventListener("click", jumpToCurrentPassage);
window.addEventListener("scroll", queueJumpToCurrentVisibility, { passive: true });
window.addEventListener("resize", queueJumpToCurrentVisibility, { passive: true });

elements.seekRange.addEventListener("input", () => {
  state.isSeeking = true;
  const targetWord = (Number(elements.seekRange.value) / 1000) * totalWords();
  updateProgress(targetWord);
  updateActiveBlock(state.chunks[chunkIndexForWord(targetWord)]);
});

elements.seekRange.addEventListener("change", () => {
  const targetWord = (Number(elements.seekRange.value) / 1000) * totalWords();
  state.isSeeking = false;
  seekToIndex(chunkIndexForWord(targetWord), true, targetWord);
});

elements.voiceButton.addEventListener("click", () => {
  elements.voiceSheet.showModal();
  refreshSavedModels();
});
elements.engineOptions.addEventListener("click", (event) => {
  const button = event.target.closest("[data-engine]");
  if (button && !button.disabled) selectModelChoice(engineChoiceId(button.dataset.engine));
});
elements.modelOptions.addEventListener("click", (event) => {
  const button = event.target.closest("[data-model-choice]");
  if (button && !button.disabled) selectModelChoice(button.dataset.modelChoice);
});
elements.naturalVoiceSelect.addEventListener("change", () => {
  state.neuralVoice = elements.naturalVoiceSelect.value;
  localStorage.setItem(`${STORAGE_PREFIX}neural-voice`, state.neuralVoice);
  state.ttsBackend?.prefetchVoice(state.neuralVoice);
  neuralPlayer.invalidate();
  updateEngineUI();
});
if (elements.kittenVoiceSelect) {
  elements.kittenVoiceSelect.addEventListener("change", () => {
    const next = elements.kittenVoiceSelect.value;
    if (!kittenVoicesFor(state.kittenModel).includes(next) || next === state.kittenVoice) return;
    state.kittenVoice = next;
    localStorage.setItem(kittenVoiceKey(state.kittenModel), next);
    neuralPlayer.invalidate();
    updateEngineUI();
  });
}
elements.offlineToggle.addEventListener("click", toggleOffline);
window.addEventListener("online", updateConnectionState);
window.addEventListener("offline", updateConnectionState);
updateConnectionState();
let storageSheetPromise = null;
function loadStorageSheet() {
  storageSheetPromise ||= import("./storage-sheet.js").then(({ createStorageSheet }) => createStorageSheet({
    elements,
    showToast,
    neuralPlayer,
    resetNeuralWorker,
    refreshSavedModels,
    forgetOpenWork: () => { state.article = null; },
  }));
  storageSheetPromise.catch(() => { storageSheetPromise = null; });
  return storageSheetPromise;
}
elements.sleepButton.addEventListener("click", openSleepSheet);
elements.sleepOptions.addEventListener("click", (event) => {
  const button = event.target.closest("[data-sleep]");
  if (button) startSleepTimer(button.dataset.sleep);
});
$("#sleep-extend").addEventListener("click", () => {
  // From "end of chapter", five more minutes means a timer.
  if (sleepTimer.mode === "chapter") sleepTimer.start(5);
  else sleepTimer.extend(5);
});
$("#sleep-off").addEventListener("click", () => {
  sleepTimer.clear();
  elements.sleepSheet.close();
  showToast("Sleep timer off.");
});
elements.advancedSettingsButton.addEventListener("click", () => {
  elements.voiceSheet.close();
  elements.advancedSheet.showModal();
  loadStorageSheet().then((sheet) => sheet.refresh()).catch(() => showToast("Storage details couldn’t load."));
});
elements.voiceSelect.addEventListener("change", () => {
  state.selectedVoice = state.voices.find((voice) => voice.voiceURI === elements.voiceSelect.value) || state.selectedVoice;
  localStorage.setItem(`${STORAGE_PREFIX}voice`, state.selectedVoice?.voiceURI || "");
  if (state.engine === "system") {
    elements.voiceName.textContent = state.selectedVoice?.name || "System voice";
    if (state.playback === "playing") startSpeechAt(state.currentIndex);
    else if (state.playback === "paused") stopSpeech("paused");
  }
});

elements.previewVoice.addEventListener("click", () => {
  if (state.engine === "neural") previewNaturalVoice();
  else previewSystemVoice();
});

elements.rateRange.addEventListener("input", () => setRate(elements.rateRange.value, false));
elements.rateRange.addEventListener("change", () => {
  if (state.engine === "system" && state.playback === "playing") startSpeechAt(state.currentIndex);
  else if (state.engine === "system" && state.playback === "paused") stopSpeech("paused");
});
elements.rateButton.addEventListener("click", () => {
  if (window.matchMedia("(max-width: 780px)").matches) {
    elements.voiceSheet.showModal();
    return;
  }
  const rates = [0.85, 1, 1.15, 1.3];
  const next = rates.find((rate) => rate > state.rate + 0.01) ?? rates[0];
  setRate(next);
});

elements.followToggle.addEventListener("change", () => {
  state.follow = elements.followToggle.checked;
  localStorage.setItem(`${STORAGE_PREFIX}follow`, String(state.follow));
});

elements.downloadNeural.addEventListener("click", () => {
  const action = state.pendingNeuralAction;
  state.pendingNeuralAction = null;
  localStorage.setItem(neuralConsentKey(), "true");
  if (elements.voiceSheet.open) elements.voiceSheet.close();
  elements.neuralSheet.close();
  enableAudioSession();
  action?.();
});

elements.mediaAudio.addEventListener("loadedmetadata", applyMediaPlaybackRate);

elements.loadingCancel.addEventListener("click", () => {
  state.contentAbortController?.abort();
  state.contentAbortController = null;
  state.contentRequestId += 1;
  hideLoading();
  showToast("Opening cancelled");
});

elements.setupButton.addEventListener("click", () => elements.setupSheet.showModal());
$$('[data-close-dialog]').forEach((button) => {
  button.addEventListener("click", () => button.closest("dialog").close());
});

for (const dialog of $$("dialog")) {
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
}

elements.neuralSheet.addEventListener("close", () => {
  state.pendingNeuralAction = null;
});

elements.copyBookmarklet.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(elements.copyBookmarklet.dataset.code);
    showToast("Bookmarklet code copied");
  } catch {
    showToast("Drag the “Listen with Hear” button to Safari’s Favorites Bar.");
  }
});

elements.shareButton.addEventListener("click", async () => {
  const shareData = {
    title: `${state.article.title} — Hear`,
    url: state.article.source === "local" ? location.origin + location.pathname : location.href,
  };
  try {
    if (navigator.share) await navigator.share(shareData);
    else {
      await navigator.clipboard.writeText(location.href);
      showToast("Listening link copied");
    }
  } catch (error) {
    if (error.name !== "AbortError") showToast("Couldn’t share this link.");
  }
});

document.addEventListener("keydown", (event) => {
  const isTyping = /INPUT|TEXTAREA|SELECT/.test(event.target.tagName) || event.target.isContentEditable;
  // Browser shortcuts (⌘← is Back) and open sheets keep their keys.
  if (isTyping || !state.article || event.metaKey || event.ctrlKey || event.altKey || $("dialog[open]")) return;
  if (event.code === "Space") {
    // Space presses whatever button or link has focus.
    if (event.target.closest?.("button, a, summary")) return;
    event.preventDefault();
    togglePlayback();
  } else if (event.code === "ArrowLeft") {
    event.preventDefault();
    skipSeconds(-15);
  } else if (event.code === "ArrowRight") {
    event.preventDefault();
    skipSeconds(15);
  }
});

window.addEventListener("beforeunload", savePosition);
if (supportsSpeech) {
  synth.addEventListener?.("voiceschanged", loadVoices);
  synth.onvoiceschanged = loadVoices;
}

setRate(state.rate, false);
markInterruptedWebGpuProbe();
console.log({
  crossOriginIsolated,
  sharedArrayBuffer: typeof SharedArrayBuffer !== "undefined",
  cores: navigator.hardwareConcurrency,
});
document.documentElement.dataset.crossOriginIsolated = String(crossOriginIsolated);
document.documentElement.dataset.sharedArrayBuffer = String(typeof SharedArrayBuffer !== "undefined");
document.documentElement.dataset.hardwareConcurrency = String(navigator.hardwareConcurrency || "");
requestPersistentStorage().then((persisted) => console.info("[Hear TTS] persistent storage", { persisted }));
elements.followToggle.checked = state.follow;
setBookmarklet();
loadVoices();
initMediaSession();
elements.libraryButton.hidden = true;
setDiscoveryMode("books", { focus: false });
updateContinueListening();
// Saves interrupted by closing Hear carry on.
if (localStorage.getItem(`${STORAGE_PREFIX}save-queue`)) loadLibraryView().then((view) => view.run()).catch(() => {});

// The catalogue entry behind a ?source=…&book=… link, or null.
async function findBook(source, book) {
  if (source === "collection") return (await loadCollectionModule()).findCollectionBook(book);
  if (OPEN_LIBRARIES[source]) return (await loadOpenLibraryModule()).findOpenLibraryBook(source, book);
  if (source === "standard") {
    return {
      id: `standard:${book}`,
      source,
      sourceLabel: "Standard Ebooks",
      title: book.replaceAll("-", " "),
      author: "Standard Ebooks",
      description: "A carefully produced public-domain edition.",
      sourceUrl: `https://standardebooks.org/ebooks/${book}`,
    };
  }
  return {
    id: `gutenberg:${book}`,
    gutenbergId: book,
    source: "gutenberg",
    sourceLabel: "Project Gutenberg",
    title: `Project Gutenberg #${book}`,
    author: "Project Gutenberg",
    description: "A public-domain edition from Project Gutenberg.",
    sourceUrl: `https://www.gutenberg.org/ebooks/${book}`,
  };
}

async function openBook(source, book, { historyMode }) {
  const cached = await getCachedWork(`${source}:${book}`).catch(() => null);
  // Offline, a book already prepared on this device still opens. Collection
  // books are looked up either way, in case the file on the shelf changed.
  const item = cached && source !== "collection" ? null : await findBook(source, book).catch(() => null);
  if (isCurrentCachedWork(cached, item)) activateWork(cached, { historyMode });
  else if (item) await loadCatalogItem(item, { historyMode });
  else {
    showToast(source === "collection" ? "That book isn’t in the collection." : "That book couldn’t be found.");
    navigateToLibrary({ historyMode: "replace", scrollTop: false });
  }
}

async function resolveCurrentRoute({ historyMode = "none", routeState = history.state } = {}) {
  if (routeState?.view === "library") {
    navigateToLibrary({ historyMode, scrollTop: false });
    return;
  }
  if (routeState?.view === "saved") {
    await navigateToSaved({ historyMode, scrollTop: false });
    return;
  }

  if (routeState?.work) {
    if (state.article?.key === routeState.work) {
      showReaderView({ scrollTop: false });
      return;
    }
    const cached = await getCachedWork(routeState.work).catch(() => null);
    if (cached) {
      activateWork(cached, { historyMode });
      return;
    }
  }

  const params = new URLSearchParams(location.search);
  const input = params.get("url") || (
    params.get("title")
      ? `${safeLanguage(params.get("lang") || "en")}:${params.get("title")}`
      : ""
  );
  // The Send to Hear shortcut opens ?via=shortcut&url=… and copies the whole
  // article, for Paste, in case Hear is offline or there was no link.
  const viaShortcut = params.get("via") === "shortcut";
  if (input) {
    const linked = params.get("url") && bookFromUrl(input);
    if (linked) await openBook(linked.source, linked.book, { historyMode });
    else await loadArticle(input, { historyMode, viaShortcut });
    return;
  }
  if (viaShortcut) showToast("Tap “Paste a shared article” to open what you shared.");
  if (params.get("view") === "library") {
    await navigateToSaved({ historyMode, scrollTop: false });
    return;
  }
  if (isBookId(params.get("source"), params.get("book"))) {
    await openBook(params.get("source"), params.get("book"), { historyMode });
    return;
  }
  navigateToLibrary({ historyMode, scrollTop: false });
}

window.addEventListener("popstate", (event) => {
  resolveCurrentRoute({ historyMode: "none", routeState: event.state });
});

// Links, text and files shared to Hear (sw.js) or saved while offline.
// `#hear=` comes from the iPhone "Send to Hear" shortcut; the fragment never
// reaches a server.
const sharedId = new URLSearchParams(location.search).get("shared");
const SHARE_HASH = /^#(?:hear|share|url|title|html|text)=/;
const sharedHash = SHARE_HASH.test(location.hash) ? location.hash : "";
if (sharedId || sharedHash) {
  history.replaceState(libraryRouteState(), "", location.pathname);
  if (sharedId === "failed") showToast("Hear couldn’t receive that share. Try sharing it again.");
}
resolveCurrentRoute({ historyMode: "replace" }).finally(async () => {
  const inbox = await shareInbox();
  if (sharedHash) await inbox.receiveHash(sharedHash);
  inbox.processPending({ openId: sharedId || "" });
});
elements.pasteShare.addEventListener("click", () => shareInbox().then((inbox) => inbox.paste()));
// A share arriving while Hear is already open in that tab.
window.addEventListener("hashchange", () => {
  const hash = location.hash;
  if (!SHARE_HASH.test(hash)) return;
  history.replaceState(history.state, "", location.pathname + location.search);
  shareInbox().then((inbox) => inbox.receiveHash(hash));
});
registerHearServiceWorker(() => showToast("A Hear update is ready for your next visit."));
