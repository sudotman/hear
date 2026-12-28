# Hear agent guide

## Project

Hear (repo `hearwiki`) is a Vite-powered static web app that turns Wikipedia articles, Standard Ebooks, Project Gutenberg/GITenberg, Wikisource, OpenStax, and imported EPUBs into clean listening copy. It removes citations/reference sections, supports system speech voices, and uses locally generated neural voices (Kitten TTS 2 Pico/Nano/Mini WASM and Kokoro 82M WASM/WebGPU) for English works. Model choice and compute device are explicit and persisted — no auto benchmark or auto download on page load/refresh. Deployed to Cloudflare Pages at `hear.satyam.lol` (COOP/COEP via `public/_headers`).

## Important files

- `index.html` — page structure, dialogs, player, voice sheet (explicit engine/model/device), and accessible labels. Shows active model label `#active-model-label`.
- `main.js` — article fetching/cleaning, playback state, persistence (`hearwiki:tts-backend` + `hearwiki:kokoro-device` + `hearwiki:neural-voice`), Media Session, explicit engine logic, detailed generating states, and UI behavior. Following is by sentence: each chunk records `textStart`/`textEnd` in its paragraph's text (`locateSentence` in `narration-text.js`), the sentence being read is marked with the CSS Custom Highlight API (`::highlight(hear-sentence)`, the paragraph keeps `.is-speaking` as the fallback), and follow-along scrolls only when that sentence leaves the reading area (within a paragraph, only if the listener was looking at the previous sentence). Offline is explicit: the header's `#offline-status` badge, a start page that lists the works saved on this device (`showOfflineCatalog`) instead of a network error, and the reader's `#offline-toggle`, which says whether the open work is in the `hear-work-cache` IndexedDB (Hear saves every work it opens) and saves or removes that copy.
- `library-view.js` — My library (`#saved-view`, `?view=library`, lazy): the list with its filters and sorting (`arrangeLibrary`), adding by pasted links or Wikipedia search, and the save queue (`hearwiki:save-queue` in localStorage, two at a time, resumes after a reload and waits offline). `main.js` keeps the entries (`hearwiki:library-v2`: `words` for lengths, `savedAt` doesn't change on reopening), `prepareWork` (fetch and save without opening), `removeWork` (with Undo) and `createSaveButton`; anything that changes the library ends in `refreshLibraryViews`.
- `sleep-timer.js` — the timer behind `#sleep-sheet`. Its clock only runs while playing. It is ticked from `timeupdate` as well as an interval, because iOS throttles intervals on the lock screen; "end of chapter" is checked in `handleNeuralPosition` and between system-voice sentences.
- `open-library.js` — Wikisource and OpenStax (lazy). Wikisource: `api.php` search over validated texts, then the whole book as one EPUB from ws-export (never page by page: Wikimedia rate-limits that); `arrangeWikisourceSpine` drops the export's own pages and `nestedVolumes` fetches works whose chapters sit inside volumes. OpenStax: section JSON from its public archive, prose sections only. `open-library-policy.js` is the allow-list for the `/library` proxy (`functions/library.js`, and the dev server in `vite.config.js`); a new proxy path also needs `public/_routes.json` and `public/sw.js`.
- `wikipedia-today.js` — the Articles tab before a search (Wikipedia's featured feed). `article-blocks.js` — article HTML to blocks, with the excluded section names. `storage-sheet.js`, `recovery.js` — lazy parts of the storage and recovery sheets. All are split out to keep `main.js` inside its budget.
- `epub-client.js` — one EPUB worker for the whole session: Safari can refuse to start the same worker script twice under COEP.
- `neural-player.js` — `NeuralPlayer`: owns the `<audio>` element for natural voices. Generates one sentence at a time from the playhead, stitches ready sentences into padded WAV windows with pauses baked in, hands off to the next window on `timeupdate` (not `ended`, which iOS blocks when locked), and plays a silent loop while waiting. Needs ≥3 s of contiguous audio before (re)starting.
- `neural-segments.js` — sentence-level synthesis segments (≤220 chars) with structural pauses; `neural-audio.js` — PCM trim, WAV encode/decode, stitching.
- `tts-worker.js` — worker for neural backends: FIFO of single sentences, returns silence-trimmed 16-bit PCM + metrics.
- `kokoro-runtime.js` — Kokoro on plain `onnxruntime-web/wasm` (a faithful port of kokoro-js 1.2.1's frontend). transformers.js' JSEP/asyncify ONNX builds crash on iOS 26.2+, so kokoro-js is only used for WebGPU. `model-fetch.js` — shared progress + CacheStorage downloads.
- `kitten-runtime.js` — Kitten Nano 15M WASM runtime (on `onnxruntime-web/wasm`, single `EspeakBackend` phonemize → `basic_english_tokenize` → `TextCleaner` → `[0,..,10,0]`, style `min(len(text), N-1)`, unconditional `slice(-5000)` trim — must stay in sync with Python `KittenTTS_1_Onnx`).
- `tts-backends.js` — `KokoroWebGPU`/`KokoroWasm`/`KittenWasm` worker backends (`synthesize()`), `WorkerTtsBackend` lifecycle, and cached WebGPU probe (`probeKokoroWebGpu` only after explicit Kokoro+WebGPU pick).
- `collection.js` — Satyam’s collection (published by `sudotman/shelf`): validates `catalog.json` (files/covers must share the catalog’s origin), searches it, adds it as a catalogue source (byline + "Open the shelf" link show only while it is selected), and downloads a book for the EPUB worker or `pdf-import.js`. Lazy-loaded to keep `main.js` inside the 46 KB gzip budget; `collection-config.js` holds the only eager parts (`VITE_COLLECTION_URL`, default `https://shelf.satyam.lol/catalog.json`, `off` disables). Collection covers load directly with `crossorigin="anonymous"` (GitHub Pages sends CORS); browser tests mock `https://shelf.satyam.lol/**`.
- `tts-cache.js` — IndexedDB cache for generated WAVs (key: text+model+voice+speed+dtype) + persistent storage request.
- `styles.css` — visual system and responsive layout.
- `vite.config.js` — `base: "./"`, COOP/COEP headers for `crossOriginIsolated`, worker `format: "es"`, multi-entry (`main` + `webgpu-test`).
- `tts-lab/` — voice lab (multi-entry `ttsLab`, kept out of the service worker): runs Kitten 0.8, Kitten TTS 2 and Kokoro on one passage sentence by sentence, times load/first sentence/RTF, and plays each result. `?engines=…&autorun=1` runs without clicks, `&voices=1` runs every voice of each engine on the first sentences; results are on `window.hearLab`.
- `kitten2-runtime.js` — Kitten TTS 2 (KittenML, Apache-2.0) Nano/Pico/Mini, English, on `onnxruntime-web/wasm` (`Kitten2Wasm`, worker id `kitten2-wasm`, int8 or int4 weights). Follows kittenml's `kittentts2_tiny/model.py` for tokens, style row and trimming. The models were trained on misaki's G2P, so words go first through `misaki-en.js` (a port of misaki 0.9.4's lexicon stage with its gold/silver dictionaries in `g2p/misaki-us.json`: unstressed function words, `to`/`the`/`a` chosen from the next sound, capitalised-word stress; no POS tagger, so tag-dependent entries use DEFAULT), then the model repo's `g2p/cmu_misaki_us.json`, then espeak-ng mapped with misaki's `EspeakFallback` rules (no BART). Bump `KITTEN2_VERSION` in `tts-backends.js` whenever the frontend changes, since it is part of the audio cache key. Kitten segments use `KITTEN_PAUSES_MS` (longer sentence/clause/paragraph pauses, close to the model's own in-passage pauses). Hear offers only Kitten TTS 2 — Pico, Nano (recommended) and Mini — each with its own voice list (`KITTEN2_MODEL_VOICES`); a saved 0.8 choice migrates to Nano. `kitten-runtime.js` (0.8) stays for the voice lab.
- `webgpu-test/` — isolated WebGPU stress harness (20× RTF, Transformers.js Kokoro FP32) — run before allowing WebGPU on a new iOS/Safari release.
- `.github/workflows/deploy-pages.yml` — Cloudflare Pages deploy (expects `CLOUDFLARE_ACCOUNT_ID`/`CLOUDFLARE_API_TOKEN`, project `hearwiki`), not GitHub Pages.
- `public/_headers` — `Cross-Origin-Opener-Policy`/`Cross-Origin-Embedder-Policy` for WASM threading.
- `public/sw.js` + `pwa.js` — service worker (production only). `npm run build` writes the build's file list into `dist/sw.js` (`hearServiceWorkerManifest` in `vite.config.js`): the app shell is precached, the neural runtime is cached on first use only, and cached pages are re-served with COOP/COEP. Cache lookups use `ignoreVary` (hosts send `Vary: Origin`). Also receives Web Share Target POSTs at `./share-target` into the `hear-inbox` IndexedDB.
- `inbox.js` — lazy-loaded share inbox: classifies shares (link / passage / saved HTML or MHTML page / EPUB / PDF), opens them, queues links opened offline, and prepares queued items when back online. The manifest's `share_target` must stay in step with `receiveShare` in `sw.js`. iOS has no share target: `scripts/build-shortcut.py` builds and signs `public/send-to-hear.shortcut`, which opens `?via=shortcut&url=<page>` (Hear fetches and saves it, or queues it offline) and copies Safari Reader's article to the clipboard as `hear:<JSON>` for the Paste button. The same script builds `public/copy-for-hear.shortcut`, which copies the same payload and only shows a notification (for the Home Screen web app, whose storage Safari can't reach); `public/_headers` and `shortcutDownloadHeaders` in `vite.config.js` give each `.shortcut` its download name. iOS cuts links opened from another app to 2,047 characters, so never put the article in the URL. Text fields in Shortcuts actions (Get Article, Get URLs, URL Encode, Replace Text) take a token string with the variable inside, and variables inside text are bare references; `decodeSharePayload` must keep reading `hear:` JSON, the older `#hear=` base64/zip payloads and the hand-built `#url=…&title=…&html=…` format.

## Development

```bash
npm install
npm run dev
npm run build
```

Run `npm run build` after source or dependency changes. Also run `npm audit --audit-level=high` for dependency changes and `git diff --check` before handoff.

For browser/UI checks, use the bundled Playwright wrapper at `/Users/satyamkashyap/.codex/skills/playwright/scripts/playwright_cli.sh`. Test at least one mobile-sized Safari/WebKit viewport when changing playback, dialogs, responsive layout, or Media Session behavior. Keep generated screenshots and traces under `output/playwright/`; do not add test artifacts at the repository root.

## Audio behavior

- Keep the natural voice lazy-loaded and local. Article text must not be sent to a speech service. Default to the instant system voice — never auto-download or auto-benchmark a neural model on page load or refresh; downloads only after an explicit Kitten/Kokoro + device pick and `Download & listen` / `Preview` (persisted as `hearwiki:tts-backend` + `hearwiki:kokoro-device`).
- `Auto` benchmark is disabled (WebGPU benchmarking is unreliable and crashes the stress harness on some Android WebViews). Engine choice is explicit and saved: `system` (no download) | `kitten` (Kitten TTS 2 Pico / Nano / Mini · int8 · WASM; default Nano `KittenML/kitten-tts-2-nano`, default voice Edith, saved in `hearwiki:kitten2-voice` and falling back to Edith when a size lacks the saved voice) | `kokoro` (Kokoro 82M `onnx-community/Kokoro-82M-v1.0-ONNX` · q8 / uint8f16 / fp32 WASM, or fp32 WebGPU; phones default to q8 for memory, computers to uint8f16, ≈2× faster than q8 on WASM) — show the exact active model + device in `#active-model-label`, `#engine-description`, and `onProgress`/`onGenerating` text.
- Kitten Nano must exactly match Python `KittenTTS_1_Onnx`: single `EspeakBackend(preserve_punctuation=True, with_stress=True)` call, then `basic_english_tokenize` (`\w+|[^\w\s]` → `' '.join`), then per-char `TextCleaner` map over `["$", ';:,.!?…', A-Z/a-z, IPA]` → `[0, ..., 10, 0]`, style `min(len(text), voices.shape[0]-1)`, required `audio[..., :-5000]` trim.
- Kokoro WebGPU must be probed only after an explicit Kokoro+WebGPU choice (cached `probeKokoroWebGpu` with `webgpu-probe:*` keys, guarded by `gpu in navigator` and Android warning; fallback to `KokoroWasm` on probe failure).
- Make granular generating states visible: file + percent + backend (e.g. `Downloading onnx/model.onnx [kitten-wasm] · 43%`), `Generating segment 3/12 [kokoro-webgpu]`, `Synthesizing …`, with `setNeuralLoading` driving the player's progress rule and the voice sheet's `#engine-status` (no blocking overlay for model downloads). Never leave the player permanently stuck in `buffering`.
- English natural playback must use the real `<audio>` element so Media Session and iOS Control Center can control it; respect `playsinline` and `crossOriginIsolated`/`SharedArrayBuffer` for threaded WASM.
- Preserve play, pause, resume, seeking, ±15-second skips, saved position, playback rate, metadata, and lock-screen/control-center actions. Seeking only changes which sentence the scheduler generates next; finished sentences are kept. A sentence that fails twice becomes a short silence instead of ending playback.
- Persist generated WAVs in IndexedDB via `tts-cache.js` (key: text+model+voice+speed+dtype); request persistent storage. No warm prefetch on work open.
- Non-English articles should retain the system-voice fallback unless multilingual neural voices are deliberately added.
- The sleep timer must stop system and natural voices alike, keep the place, and restore the volume only after playback has stopped.
- Do not assume Safari exposes Apple’s native “Listen to Page” voice through Web Speech API.

## Content and privacy

Wikipedia, Standard Ebooks, Project Gutenberg/GITenberg, Wikisource, and OpenStax content is fetched from public APIs/caches and cleaned for narration. Keep citation markers, references, tables, and navigation furniture out of spoken chunks while leaving the original source link available. Preserve Wikimedia/Standard Ebooks/Gutenberg/OpenStax attribution and the project’s privacy promise in user-facing copy. Never send article text, generated audio, or voice preferences to a speech service.

## Editing conventions

- Prefer small, focused changes and reuse existing CSS variables/components.
- Preserve the editorial, quiet visual language; avoid generic dashboard/card treatments.
- Keep controls keyboard-accessible and provide meaningful ARIA labels/live status text.
- Use `apply_patch` for source edits. Do not overwrite unrelated user changes.
- Do not commit, push, change DNS, or alter GitHub Pages settings unless explicitly requested.

## Handoff checklist

1. `npm run build` passes (multi-entry `main` + `webgpu-test`, 11+ modules).
2. `git diff --check` passes.
3. UI changes are checked in WebKit at desktop and mobile sizes as appropriate — verify `#active-model-label` shows the exact HF repo + dtype + device, and the explicit Kokoro device selector respects `gpu in navigator` + Android warning.
4. Playback changes verify actual audio state plus `navigator.mediaSession` metadata/playback state, granular `onProgress`/`onGenerating` text, and that no download happens on page load/refresh when engine is `system`.
5. Mention any one-time model download, browser limitation (WebGPU crash on some Android WebViews), or deployment step (Cloudflare `public/_headers` COOP/COEP, `hear.satyam.lol` custom domain) in the handoff.
