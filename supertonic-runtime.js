// Supertonic 3 (Supertone, model under OpenRAIL-M) on plain onnxruntime-web
// WASM. A port of the MIT sample code in supertone-inc/supertonic (web/helper.js):
// four graphs run in turn, duration predictor → text encoder → vector
// estimator (flow-matching, `steps` times) → vocoder. No phonemizer: the model
// reads Unicode code points through unicode_indexer.json.
import * as ort from "onnxruntime-web/wasm";
import wasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import wasmModuleUrl from "onnxruntime-web/ort-wasm-simd-threaded.mjs?url";
import { fetchModelFile } from "./model-fetch.js";

const CACHE_NAME = "supertonic-cache";
const GRAPHS = ["duration_predictor", "text_encoder", "vector_estimator", "vocoder"];
export const SUPERTONIC_VOICES = ["F1", "F2", "F3", "F4", "F5", "M1", "M2", "M3", "M4", "M5"];

const REPLACEMENTS = [
  [/[–‑—]/g, "-"], [/_/g, " "], [/[“”]/g, "\""], [/[‘’´`]/g, "'"],
  [/[[\]|/#→←]/g, " "], [/[♥☆♡©\\]/g, ""], [/@/g, " at "],
  [/e\.g\.,/g, "for example, "], [/i\.e\.,/g, "that is, "],
];
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F1E6}-\u{1F1FF}]+/gu;

// Same clean-up as the sample code's UnicodeProcessor.preprocessText.
export function prepareSupertonicText(text, lang = "en") {
  let value = String(text || "").normalize("NFKD").replace(EMOJI, "");
  for (const [pattern, replacement] of REPLACEMENTS) value = value.replace(pattern, replacement);
  value = value
    .replace(/ ([,.!?;:'])/g, "$1")
    .replace(/"{2,}/g, "\"")
    .replace(/'{2,}/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  if (!/[.!?;:,'"')\]}…。」』】〉》›»]$/.test(value)) value += ".";
  return `<${lang}>${value}</${lang}>`;
}

function gaussian() {
  const u1 = Math.max(0.0001, Math.random());
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * Math.random());
}

export class SupertonicRuntime {
  constructor({ onProgress, model, steps = 8 } = {}) {
    this.onProgress = onProgress;
    this.modelId = model;
    this.root = `https://huggingface.co/${model}/resolve/main`;
    this.steps = steps;
    this.sessions = null;
    this.config = null;
    this.indexer = null;
    this.styles = new Map();
  }

  async json(path) {
    const buffer = await fetchModelFile(`${this.root}/${path}`, { cacheName: CACHE_NAME, file: path, onProgress: this.onProgress });
    return JSON.parse(new TextDecoder().decode(buffer));
  }

  async load() {
    ort.env.wasm.wasmPaths = { wasm: wasmUrl, mjs: wasmModuleUrl };
    ort.env.wasm.numThreads = self.crossOriginIsolated
      ? Math.max(1, Math.min(4, Math.floor((self.navigator?.hardwareConcurrency || 2) / 2)))
      : 1;
    this.onProgress?.({ status: "starting", file: "", progress: null });
    const [config, indexer, ...graphs] = await Promise.all([
      this.json("onnx/tts.json"),
      this.json("onnx/unicode_indexer.json"),
      ...GRAPHS.map((name) => fetchModelFile(`${this.root}/onnx/${name}.onnx`, {
        cacheName: CACHE_NAME, file: `onnx/${name}.onnx`, onProgress: this.onProgress,
      })),
    ]);
    this.config = config;
    this.indexer = indexer;
    const sessions = [];
    // One at a time: four sessions created at once peak far higher in memory.
    for (const [index, graph] of graphs.entries()) {
      this.onProgress?.({ status: "loading", file: `onnx/${GRAPHS[index]}.onnx`, progress: null });
      sessions.push(await ort.InferenceSession.create(graph, { executionProviders: ["wasm"], graphOptimizationLevel: "all" }));
    }
    const [duration, encoder, estimator, vocoder] = sessions;
    this.sessions = { duration, encoder, estimator, vocoder };
    this.onProgress?.({ status: "ready", file: "", progress: 100 });
  }

  async voice(name) {
    const id = SUPERTONIC_VOICES.includes(name) ? name : "F1";
    if (this.styles.has(id)) return this.styles.get(id);
    const pending = this.json(`voice_styles/${id}.json`).then((style) => ({
      ttl: new ort.Tensor("float32", Float32Array.from(style.style_ttl.data.flat(Infinity)), style.style_ttl.dims),
      dp: new ort.Tensor("float32", Float32Array.from(style.style_dp.data.flat(Infinity)), style.style_dp.dims),
    }));
    this.styles.set(id, pending);
    pending.catch(() => this.styles.delete(id));
    return pending;
  }

  async generate(text, { voice = "F1", speed = 1, onStage = null } = {}) {
    if (!this.sessions) throw new Error("Supertonic is not loaded.");
    const style = await this.voice(voice);
    onStage?.("synthesize");
    const prepared = prepareSupertonicText(text);
    const codes = [...prepared].map((character) => {
      const point = character.codePointAt(0);
      return point < this.indexer.length ? this.indexer[point] : -1;
    });
    const length = codes.length;
    const textIds = new ort.Tensor("int64", BigInt64Array.from(codes, BigInt), [1, length]);
    const textMask = new ort.Tensor("float32", new Float32Array(length).fill(1), [1, 1, length]);

    const { duration } = await this.sessions.duration.run({ text_ids: textIds, style_dp: style.dp, text_mask: textMask });
    // Hear's speed 1 matches Supertone's recommended 1.05.
    const seconds = duration.data[0] / (1.05 * speed);
    const { text_emb: textEmb } = await this.sessions.encoder.run({ text_ids: textIds, style_ttl: style.ttl, text_mask: textMask });

    const sampleRate = this.config.ae.sample_rate;
    const chunk = this.config.ae.base_chunk_size * this.config.ttl.chunk_compress_factor;
    const latentDim = this.config.ttl.latent_dim * this.config.ttl.chunk_compress_factor;
    const latentLength = Math.max(1, Math.ceil(Math.floor(seconds * sampleRate) / chunk));
    let latent = new Float32Array(latentDim * latentLength);
    for (let index = 0; index < latent.length; index += 1) latent[index] = gaussian();
    const latentMask = new ort.Tensor("float32", new Float32Array(latentLength).fill(1), [1, 1, latentLength]);
    const totalStep = new ort.Tensor("float32", new Float32Array([this.steps]), [1]);
    for (let step = 0; step < this.steps; step += 1) {
      const output = await this.sessions.estimator.run({
        noisy_latent: new ort.Tensor("float32", latent, [1, latentDim, latentLength]),
        text_emb: textEmb,
        style_ttl: style.ttl,
        latent_mask: latentMask,
        text_mask: textMask,
        current_step: new ort.Tensor("float32", new Float32Array([step]), [1]),
        total_step: totalStep,
      });
      latent = output.denoised_latent.data;
    }
    const { wav_tts: wav } = await this.sessions.vocoder.run({ latent: new ort.Tensor("float32", latent, [1, latentDim, latentLength]) });
    // The vocoder pads to whole latent chunks: keep the predicted length.
    const samples = Math.min(wav.data.length, Math.floor(seconds * sampleRate));
    return { audio: wav.data.slice(0, samples), samplingRate: sampleRate };
  }

  async dispose() {
    for (const session of Object.values(this.sessions || {})) await session?.release?.();
    this.sessions = null;
    this.styles.clear();
  }
}
