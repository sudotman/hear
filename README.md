# hear

![hear home screen](docs/images/hear.png)

hear is a private, browser-based listening library for web articles, public-domain books, drm-free epubs, and text-based pdfs. it cleans text for narration, remembers listening progress, and keeps imported documents, audio, and preferences on this device. think amazon audible but without having to pay bezos!

## what it supports

- browse standard ebooks, project gutenberg, [wikisource](https://en.wikisource.org/) (volunteer-proofread editions) and [openstax](https://openstax.org/) (textbooks, without the exercises)
- start from today on wikipedia: the featured article, then what people are reading
- listen to **satyam's collection**, my own epubs and pdfs, published from [sudotman/shelf](https://github.com/sudotman/shelf)
- open wikipedia articles without citation markers, references, tables, or navigation furniture in the narration
- paste a public article URL from across the web and turn its Reader View-style text into listening copy
- recover missing public pages through an attributed [Internet Archive](https://archive.org/) snapshot, and find authorized open research copies from [arXiv](https://arxiv.org/) or [Europe PMC](https://europepmc.org/)
- import epub 2 and epub 3 files, including metadata, covers, reading order, chapters, lists, and table-based dramatic dialogue
- import research papers and other selectable-text pdfs locally, with basic two-column reading order and reference-section removal; scanned pdfs currently need OCR before import
- save articles and books to **my library** without opening them: press save on any book or search result, or paste a handful of links at once. saves run in the background, survive a reload, and wait for a connection when you're offline
- sort my library by date, title or length, filter it by articles, books, in progress, not started or finished, and undo a removal
- set a **sleep timer** for 5 to 60 minutes of listening, or for the end of the chapter. it keeps your place, and fades out where the browser allows it (not on ios)
- navigate by chapter, seek through a work, change playback speed, skip 15 seconds, and resume saved progress
- use media session controls and a real `<audio>` element for natural-voice playback on iphone control center and the lock screen
- install it as an app and use it offline, and send links, text, saved pages and documents to it from the share sheet

catalog metadata comes from the public catalogs. standard ebooks uses its compatible epub editions. project gutenberg text is loaded from the corresponding [gitenberg](https://www.gitenberg.org/) mirror and remains linked to the original [gutenberg](https://www.gutenberg.org/) edition. wikisource books are read chapter by chapter from wikimedia's page api, and openstax books are read section by section from its public archive. links to a book page at any of these sources open the book itself.

## offline and sharing

hear is a progressive web app. after one online visit, a service worker (`public/sw.js`) keeps the whole app on the device, so it opens with no connection. works you've opened, imported epubs and pdfs, generated audio and downloaded voices are already stored on the device, so they play offline too. the neural runtime (onnx runtime wasm, espeak-ng) is only cached the first time you pick kitten or kokoro, so system-voice listeners never download it. a new version installs in the background and takes over on the next visit.

once hear is installed (add to home screen, or install from the address bar), it shows up in the system share sheet on android and desktop chromium:

- **a link** opens straight away when online. offline, it opens the copy already on the device, or waits under **shared to hear** on the home page. hear prepares it and adds it to my library when you're back online.
- **a passage of text** (60 words or more) becomes a work as it is, with no network.
- **a saved web page** (`.html`, or chrome's `.mhtml` "download page" files) is cleaned for listening on the device, offline, with its original address kept.
- **an epub or pdf** is imported locally, the same as the import button.

### iphone and ipad

safari doesn't support the web share target api, so a website can't appear in the ios share sheet. hear ships an apple shortcut instead, **send to hear** (`public/send-to-hear.shortcut`, linked from "set up the share shortcut" on the articles tab). in safari, share → send to hear does two things: it opens `hear.satyam.lol/?via=shortcut&url=<the page>`, so hear fetches the article and saves a copy in my library (offline, the link waits in the inbox until you're back online), and it pulls the article out with safari reader on the phone and copies it to the clipboard. so offline, or in the home-screen web app, tap "paste a shared article" to listen straight away. the article can't travel in the link itself: ios cuts links opened from another app to 2,047 characters.

shortcuts opens links in safari, which keeps its storage apart from a home-screen web app. keep hear in safari (on ios 26, turn off "open as web app" when adding it to the home screen), or use paste in the web app. for that, there's a second shortcut, **copy for hear** (`public/copy-for-hear.shortcut`): it copies the article the same way and opens nothing, so you paste it into hear whenever you like. the setup sheet also lists the steps to build the shortcut by hand.

`python3 scripts/build-shortcut.py` rebuilds and signs both shortcuts (macos, `shortcuts sign`). `?url=` links (the mac bookmarklet and older shortcuts) open the saved copy offline, or join the inbox.

## satyam's collection

the catalogue on the home page offers it as a source next to standard ebooks and gutenberg, read from `https://shelf.satyam.lol/catalog.json`, and its books also turn up in book searches. opening one downloads the epub or pdf into the browser and prepares it on the device, exactly like an import. any site serving the same `catalog.json` with cors can be hooked in instead: build with `VITE_COLLECTION_URL=https://example.com/catalog.json`, or `VITE_COLLECTION_URL=off` to remove the section. to try a local shelf, run `npm run dev` in the shelf repo and `VITE_COLLECTION_URL=http://localhost:4321/catalog.json npm run dev` here.

## voices

voice and compute choices are explicit and saved on this device. fresh installs use the instant system voice. please configure it yourself for a better natural voice! 

the voices are;
- **instant — system voice:** the browser's web speech api. it starts immediately and is the fallback for non-english works.
- **efficient — kitten:** kitten tts 2 (`int8`, edith by default) through `onnxruntime-web/wasm`, in three sizes: pico (7m, four voices, about 28 mb with the runtime), nano (17m, `KittenML/kitten-tts-2-nano`, ten voices, about 40 mb, recommended) and mini (82m, eleven voices, about 106 mb). a saved kitten 0.8 choice moves to nano.
- **natural — kokoro:** kokoro 82m, `onnx-community/Kokoro-82M-v1.0-ONNX`; use `q8` with `wasm` or `fp32` with `webgpu`.

i personal recommend kitten-mini for the smoothest playback

the kokoro device choice (`wasm` or `webgpu`) is explicit and saved. webgpu is probed only after choosing kokoro + webgpu, with a cached probe, a `gpu in navigator` guard, an android warning, and fallback to wasm. the active model row shows the selected repository, dtype, and device.

the first kitten or kokoro playback may download about 60–100 mb. models are cached in the browser, and nothing downloads until the user chooses a neural voice. generation reports the file, percentage, backend, passage, and progress state. generated sentences are stored in indexeddb by text, model, voice, speed, and dtype. playback generates one sentence at a time just ahead of the listener, stitches ready sentences into longer clips with their pauses built in, and keeps the audio session alive with silence while it waits, so it survives the lock screen.

safari does not expose its native “listen to page” siri voice to web page javascript. it can still be used from safari's page menu on hear's cleaned reader view.

## privacy

imported epub and pdf text, generated audio, listening history, progress, and voice preferences are not sent to a speech service. public web pages are fetched through Hear only when the listener opens their URL so sites that block browser CORS can still work; the response is not cached at the server. archive and open-access lookups send only the requested public URL or DOI to the named repository. cleaned works use indexeddb, while preferences and progress use browser storage. source links and attribution remain attached to every work.

## run locally

```bash
npm install
npm run dev
```

create a production build with `npm run build`; output is written to `dist/`.

## urls

```text
wikipedia:          ?lang=en&title=apollo+11
wikipedia (url):   ?url=https://en.wikipedia.org/wiki/Art
web article:       ?url=https://example.com/an-article
standard ebooks:   ?source=standard&book=jane-austen/pride-and-prejudice
project gutenberg: ?source=gutenberg&book=1342
collection:        ?source=collection&book=meditations
```

imported epubs and pdfs do not create shareable urls because their contents stay in that browser.

## webgpu stress test

`/webgpu-test/` is a separate build entry for testing kokoro fp32. it reports real-time factor across 20 generations and keeps the last wav for inspection - not necessary anymore

## deploy with cloudflare pages

github pages cannot provide the coop/coep headers required for wasm multithreading. the deployment workflow targets a cloudflare pages project named `hearwiki` and expects these github actions secrets:

- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_API_TOKEN` with pages edit permission

`public/_headers` sets:

```text
cross-origin-opener-policy: same-origin
cross-origin-embedder-policy: require-corp
```

the actions build under my subdomain i.e. hear.satyam.lol

## content and attribution

availability and public-domain status can vary by jurisdiction; the source library's terms apply. wikipedia text is reused under the [creative commons attribution-sharealike license](https://creativecommons.org/licenses/by-sa/4.0/), and wikimedia images retain their source licenses.

kokoro and its model weights are distributed under the apache 2.0 license.
