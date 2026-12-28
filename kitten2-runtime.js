// Kitten TTS 2 (KittenML, Apache-2.0) Nano / Pico / Mini, English, on plain
// onnxruntime-web WASM. Synthesis follows kittenml's kittentts2_tiny/model.py:
// tokens [0] + phonemes + [10] + [0], the voice pack row for the token count
// (short inputs: see MIN_STYLE_ROW), `input_ids, style, speed -> waveform, durations`,
// the end token's frames cut, 5 ms fades.
//
// Text frontend: the models were trained on misaki's English G2P (its gold
// and silver lexicons, then CMUdict, then a small BART for unknown words), as
// kittenml's frontend/english.py still does. Here: misaki's lexicon stage
// (misaki-en.js, with g2p/misaki-us.json), then the model repository's
// CMUdict-in-misaki-spelling (g2p/cmu_misaki_us.json), then espeak-ng in place
// of the BART, mapped onto misaki's alphabet with the rules of misaki's own
// EspeakFallback. Numbers also go to espeak. Close to training, not identical:
// there is no part-of-speech tagger, so tag-dependent entries use their
// default form.
import * as ort from "onnxruntime-web/wasm";
import wasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import wasmModuleUrl from "onnxruntime-web/ort-wasm-simd-threaded.mjs?url";
import { phonemize } from "phonemizer";
import { parseNpzVoices } from "./kitten-runtime.js";
import { normalizeText } from "./kokoro-runtime.js";
import { fetchModelFile } from "./model-fetch.js";
import { finishPhonemes, MisakiLexicon, nextContext, START_CONTEXT } from "./misaki-en.js";
import misakiLexiconUrl from "./g2p/misaki-us.json?url";

const CACHE_NAME = "kitten2-cache";
const END_TOKEN = 10;
// The voice pack holds one style row per input length, and a short input on
// its own row comes out in another voice (Edith two to three semitones high).
// kittenml reads whole passages, so its short sentences sit inside a longer
// input; Hear reads one sentence at a time. So an input shorter than
// MIN_STYLE_ROW tokens is read after CONTEXT_LEAD, in one pass, and only its
// own frames are kept (the durations output says where it starts). Measured
// against the same sentences read inside their paragraph, this matches their
// pitch and pace; a longer row on its own fixed the pitch but slowed them.
const MIN_STYLE_ROW = 60;
const CONTEXT_LEAD = "The room was quiet, and the evening light fell softly across the open pages of the book";
const CUT_SEARCH_FRAMES = 8;
export const KITTEN2_MODELS = ["KittenML/kitten-tts-2-nano", "KittenML/kitten-tts-2-mini", "KittenML/kitten-tts-2-pico"];

// misaki.espeak.EspeakFallback.E2M and its American clean-up, for espeak
// output without tie marks (so diphthongs and affricates are letter pairs).
const ESPEAK_TO_MISAKI = [
  [/dʒ/g, "ʤ"], [/tʃ/g, "ʧ"],
  [/aɪ/g, "I"], [/aʊ/g, "W"], [/eɪ/g, "A"], [/ɔɪ/g, "Y"], [/oʊ/g, "O"],
  [/ʲo/g, "jo"], [/ʲə/g, "jə"], [/ʲ/g, ""],
  [/ɚ/g, "əɹ"], [/r/g, "ɹ"], [/[xç]/g, "k"], [/ɐ/g, "ə"], [/ɬ/g, "l"], [/̃/g, ""],
  [/ɜːɹ/g, "ɜɹ"], [/ɜː/g, "ɜɹ"], [/ɪə/g, "iə"], [/ː/g, ""],
  [/o/g, "ɔ"], [/e/g, "A"],
  [/ɾ/g, "T"], [/ʔ/g, "t"],
];

function espeakToMisaki(phonemes) {
  let value = phonemes;
  for (const [pattern, replacement] of ESPEAK_TO_MISAKI) value = value.replace(pattern, replacement);
  return value;
}

// Phonemizer v2 (Mini) folds these after v1's English output.
const FOLD_EXTRA = [[/ /g, " "], [/\t/g, " "], [/[«»‘’'~·#]/g, ""], [/g/g, "ɡ"]];

const WORD = /[A-Za-z][A-Za-z'’]*(?:-[A-Za-z][A-Za-z'’]*)*|\d[\d,]*(?:\.\d+)?|[;:,.!?—…"()“”«»]|\s+|./g;

// misaki writes quotation marks as “ and ” (spaCy's `` and '' tags), and
// brackets as ( and ). The models barely saw the straight " in training: after
// one, every later phoneme gets a single frame, so a quoted phrase at the end
// of a sentence ("abundance denial") is swallowed.
function punctuation(piece, before) {
  if (piece === "«") return "(";
  if (piece === "»") return ")";
  if (piece === '"' || piece === "“" || piece === "”") return !before || /[\s(—]$/.test(before) ? "“" : "”";
  return piece;
}

export class Kitten2Runtime {
  constructor({ onProgress, model, weights = "int8" } = {}) {
    this.onProgress = onProgress;
    this.modelId = KITTEN2_MODELS.includes(model) ? model : KITTEN2_MODELS[0];
    this.root = `https://huggingface.co/${this.modelId}/resolve/main`;
    this.weights = weights === "int4" ? "int4" : "int8";
    this.session = null;
    this.lexicon = null;
    this.misaki = null;
    this.contextLead = null;
    this.vocab = null;
    this.voices = null;
    this.config = null;
  }

  async file(path, parse = "buffer") {
    const buffer = await fetchModelFile(`${this.root}/${path}`, { cacheName: CACHE_NAME, file: path, onProgress: this.onProgress });
    return parse === "json" ? JSON.parse(new TextDecoder().decode(buffer)) : buffer;
  }

  async load() {
    ort.env.wasm.wasmPaths = { wasm: wasmUrl, mjs: wasmModuleUrl };
    ort.env.wasm.numThreads = self.crossOriginIsolated
      ? Math.max(1, Math.min(4, Math.floor((self.navigator?.hardwareConcurrency || 2) / 2)))
      : 1;
    this.onProgress?.({ status: "starting", file: "", progress: null });
    this.config = await this.file("config.json", "json");
    const english = this.config.languages.en;
    const modelFile = (english.model_files || {})[this.weights] || english.model_file;
    const [vocab, lexicon, misaki, voices, model] = await Promise.all([
      this.file(this.config.vocab || "vocab.json", "json"),
      this.file(`${this.config.g2p_dir || "g2p"}/cmu_misaki_us.json`, "json"),
      fetchModelFile(new URL(misakiLexiconUrl, import.meta.url).href, { cacheName: CACHE_NAME, file: "misaki-us.json", onProgress: this.onProgress })
        .then((buffer) => JSON.parse(new TextDecoder().decode(buffer))),
      this.file(english.voices).then(parseNpzVoices),
      this.file(modelFile),
    ]);
    this.vocab = new Map(Object.entries(vocab));
    this.lexicon = lexicon;
    this.useMisaki(misaki);
    this.voices = voices;
    this.voiceKeys = Object.fromEntries((this.config.voices.en || []).map((voice) => [voice.name.toLowerCase(), voice.key]));
    this.onProgress?.({ status: "loading", file: modelFile, progress: null });
    this.session = await ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ["wasm"] });
    this.onProgress?.({ status: "ready", file: "", progress: 100 });
  }

  useMisaki(data) {
    this.misaki = new MisakiLexicon(data);
    // An all-capitals word misaki does not know goes to CMUdict, not spelled.
    this.misaki.fallbackKnows = (word) => Boolean(this.lookup(word));
  }

  // CMUdict, as kittenml's Fallback: the whole word, a possessive, or its
  // hyphenated parts.
  lookup(word) {
    // A closing single quote ('abundance denial') is not part of the word.
    const lower = word.toLowerCase().replace(/’/g, "'").replace(/(?<!s)'+$/, "");
    if (this.lexicon[lower]) return this.lexicon[lower];
    // misaki's possessive rule
    if (lower.endsWith("'s") && this.lexicon[lower.slice(0, -2)]) {
      const stem = this.lexicon[lower.slice(0, -2)];
      return stem + (/[ptkfθ]$/.test(stem) ? "s" : /[szʃʒʧʤ]$/.test(stem) ? "ᵻz" : "z");
    }
    if (lower.includes("-")) {
      const parts = lower.split("-").filter(Boolean).map((part) => this.lexicon[part]);
      if (parts.every(Boolean)) return parts.join(" ");
    }
    return null;
  }

  async espeak(text) {
    return espeakToMisaki((await phonemize(text, "en-us")).join(" "));
  }

  async phonemes(text) {
    const pieces = normalizeText(String(text || "")).match(WORD) || [];
    const items = [];
    for (const piece of pieces) {
      if (/^\s+$/.test(piece)) items.push({ kind: "space", ps: " " });
      else if (/^[;:,.!?—…"()“”«»]$/.test(piece)) {
        const before = items.at(-1);
        items.push({ kind: "punct", text: piece, ps: punctuation(piece, before ? before.ps ?? before.text : "") });
      }
      else if (/^[A-Za-z]/.test(piece)) {
        // misaki's lexicon first; context only picks a form, so a word it
        // knows anywhere it knows everywhere.
        if (this.misaki?.compound(piece) != null) items.push({ kind: "misaki", text: piece });
        else items.push({ kind: "word", text: piece, ps: this.lookup(piece) });
      } else if (/^\d/.test(piece)) items.push({ kind: "word", text: piece.replace(/,/g, ""), ps: null });
    }
    // espeak for what the lexicons lack, one call each (they are few).
    await Promise.all(items.filter((item) => item.kind === "word" && !item.ps).map(async (item) => {
      item.ps = await this.espeak(item.text);
    }));
    // misaki reads right to left: "to", "the" and words at a pause take their
    // form from the sound that follows.
    let context = START_CONTEXT;
    for (let index = items.length - 1; index >= 0; index -= 1) {
      const item = items[index];
      if (item.kind === "space") continue;
      if (item.kind === "misaki") item.ps = finishPhonemes(this.misaki.compound(item.text, context));
      context = nextContext(context, item.ps, item.text);
    }
    let phonemes = items.map((item) => item.ps).join("").replace(/ +([;:,.!?…])/g, "$1").replace(/\s+/g, " ").trim();
    if (this.config.phonemizer === "v2") for (const [pattern, replacement] of FOLD_EXTRA) phonemes = phonemes.replace(pattern, replacement);
    return phonemes;
  }

  tokens(phonemes) {
    const ids = [];
    for (const symbol of phonemes) {
      if (this.vocab.has(symbol)) ids.push(this.vocab.get(symbol));
      else if (symbol === "(" || symbol === ")") ids.push(this.vocab.get(","));
    }
    return [0, ...ids.slice(0, 506), END_TOKEN, 0];
  }

  async generate(text, { voice = "Eleanor", speed = 1, onStage = null } = {}) {
    if (!this.session) throw new Error("Kitten TTS 2 is not loaded.");
    const key = this.voiceKeys[String(voice).toLowerCase()] || this.config.voices.en[0].key;
    const pack = this.voices[key];
    if (!pack) throw new Error(`Kitten TTS 2 voice “${voice}” is unavailable.`);
    onStage?.("phonemize");
    const phonemes = await this.phonemes(text);
    let ids = this.tokens(phonemes);
    // Tokens of context before the text (see MIN_STYLE_ROW).
    let lead = 0;
    if (ids.length - 1 < MIN_STYLE_ROW) {
      // A fragment of a split sentence continues a clause, a sentence follows one.
      this.contextLead ??= await this.phonemes(CONTEXT_LEAD);
      const context = `${this.contextLead}${/^[^A-Za-z]*[a-z]/.test(text) ? "," : "."} `;
      lead = this.tokens(context).length - 3;
      ids = this.tokens(context + phonemes);
    }
    const [rows, width] = pack.shape;
    const row = Math.min(ids.length - 1, rows - 1);
    onStage?.("synthesize");
    const result = await this.session.run({
      input_ids: new ort.Tensor("int64", BigInt64Array.from(ids, BigInt), [1, ids.length]),
      style: new ort.Tensor("float32", pack.data.slice(row * width, (row + 1) * width), [1, width]),
      speed: new ort.Tensor("float32", new Float32Array([speed]), [1]),
    });
    const [waveName, durationName] = this.session.outputNames;
    const wave = result[waveName].data;
    const durations = Array.from(result[durationName].data, Number);
    const total = durations.reduce((sum, value) => sum + value, 0);
    const perFrame = Math.max(1, Math.round(wave.length / Math.max(total, 1)));
    const trail = Math.max(0, durations.at(-1) - 1) * perFrame;
    // The start token and the context's tokens come first. The audio runs two
    // or three frames ahead of the durations, so cut at the quietest frame of
    // the pause just before the text, not at its first frame.
    let start = 0;
    if (lead) {
      const boundary = durations.slice(0, lead + 1).reduce((sum, value) => sum + value, 0);
      let lowest = Infinity;
      for (let frame = Math.max(0, boundary - CUT_SEARCH_FRAMES); frame <= boundary; frame += 1) {
        let energy = 0;
        for (let index = frame * perFrame; index < (frame + 1) * perFrame && index < wave.length; index += 1) energy += wave[index] * wave[index];
        if (energy < lowest) {
          lowest = energy;
          start = frame * perFrame;
        }
      }
    }
    let audio = wave.slice(start, start + trail + perFrame < wave.length ? wave.length - trail : wave.length);
    for (let index = 0; index < audio.length; index += 1) audio[index] = Math.max(-1, Math.min(1, audio[index]));
    const fade = Math.min(120, Math.floor(audio.length / 8));
    for (let index = 0; index < fade; index += 1) {
      audio[index] *= index / fade;
      audio[audio.length - 1 - index] *= index / fade;
    }
    return { audio, samplingRate: this.config.sample_rate || 24_000 };
  }

  async dispose() {
    await this.session?.release?.();
    this.session = null;
  }
}
