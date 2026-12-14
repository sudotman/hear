// Kitten TTS 2 (KittenML, Apache-2.0) Nano / Pico / Mini, English, on plain
// onnxruntime-web WASM. Synthesis follows kittenml's kittentts2_tiny/model.py:
// tokens [0] + phonemes + [10] + [0], the voice pack row for the token count,
// `input_ids, style, speed -> waveform, durations`, the end token's frames cut,
// 5 ms fades.
//
// Text frontend (prototype): the models were trained on misaki's English G2P
// (lexicon, then CMUdict, then a small BART for unknown words). Here each word
// is looked up in the repository's CMUdict-in-misaki-spelling
// (g2p/cmu_misaki_us.json); anything else (unknown words, numbers) goes
// through espeak-ng, mapped onto misaki's alphabet with the rules of misaki's
// own EspeakFallback. Close to training, not identical.
import * as ort from "onnxruntime-web/wasm";
import wasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import wasmModuleUrl from "onnxruntime-web/ort-wasm-simd-threaded.mjs?url";
import { phonemize } from "phonemizer";
import { parseNpzVoices } from "./kitten-runtime.js";
import { normalizeText } from "./kokoro-runtime.js";
import { fetchModelFile } from "./model-fetch.js";

const CACHE_NAME = "kitten2-cache";
const END_TOKEN = 10;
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
    const [vocab, lexicon, voices, model] = await Promise.all([
      this.file(this.config.vocab || "vocab.json", "json"),
      this.file(`${this.config.g2p_dir || "g2p"}/cmu_misaki_us.json`, "json"),
      this.file(english.voices).then(parseNpzVoices),
      this.file(modelFile),
    ]);
    this.vocab = new Map(Object.entries(vocab));
    this.lexicon = lexicon;
    this.voices = voices;
    this.voiceKeys = Object.fromEntries((this.config.voices.en || []).map((voice) => [voice.name.toLowerCase(), voice.key]));
    this.onProgress?.({ status: "loading", file: modelFile, progress: null });
    this.session = await ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ["wasm"] });
    this.onProgress?.({ status: "ready", file: "", progress: 100 });
  }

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

  async phonemes(text) {
    const pieces = normalizeText(String(text || "")).match(WORD) || [];
    const out = [];
    const unknown = [];
    for (const piece of pieces) {
      if (/^\s+$/.test(piece)) out.push(" ");
      else if (/^[;:,.!?—…"()“”«»]$/.test(piece)) out.push(punctuation(piece, out.at(-1)));
      else if (/^[A-Za-z]/.test(piece)) {
        const known = this.lookup(piece);
        if (known) out.push(known);
        else {
          unknown.push(out.length);
          out.push(piece);
        }
      } else if (/^\d/.test(piece)) {
        unknown.push(out.length);
        out.push(piece.replace(/,/g, ""));
      }
    }
    // espeak for what the lexicon lacks, one call each (they are few).
    await Promise.all(unknown.map(async (index) => {
      const spoken = (await phonemize(out[index], "en-us")).join(" ");
      out[index] = espeakToMisaki(spoken);
    }));
    let phonemes = out.join("").replace(/ +([;:,.!?…])/g, "$1").replace(/\s+/g, " ").trim();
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
    const ids = this.tokens(await this.phonemes(text));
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
    let audio = trail + perFrame < wave.length ? wave.slice(0, wave.length - trail) : wave.slice();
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
