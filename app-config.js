export const KOKORO_MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";
// Kitten TTS 2 (KittenML, Apache-2.0) in its three sizes. Nano is the
// recommended Kitten. The 0.8 models are no longer offered: a saved 0.8
// choice moves to Nano 2 (main.js).
export const KITTEN2_PICO_MODEL = "KittenML/kitten-tts-2-pico";
export const KITTEN2_NANO_MODEL = "KittenML/kitten-tts-2-nano";
export const KITTEN2_MINI_MODEL = "KittenML/kitten-tts-2-mini";
export const KITTEN_08_NANO_MODEL = "onnx-community/KittenTTS-Nano-v0.8-ONNX";
export const KITTEN_DEFAULT_MODEL = KITTEN2_NANO_MODEL;

// Measured on the plain WASM build: q8's int8 convolutions are the slow part.
// uint8f16 keeps 8-bit matmul weights but leaves convolutions unquantised,
// so it runs about as fast as fp32 (≈2× q8 with four threads) at a third of
// the download, for ≈190 MB more memory. Phones default to q8 (memory is
// what gets tabs killed); computers default to uint8f16. Retired choices
// (fp16, q4, q4f16, uint8, q8f16) migrate to the device default.
export const KOKORO_DTYPES = ["q8", "uint8f16", "fp32"];
export const KOKORO_MODEL_FILES = Object.freeze({
  q8: "onnx/model_quantized.onnx",
  uint8f16: "onnx/model_uint8f16.onnx",
  fp32: "onnx/model.onnx",
});
export const KITTEN_DTYPES = ["fp32"];
export const KITTEN_MODELS = [KITTEN2_PICO_MODEL, KITTEN2_NANO_MODEL, KITTEN2_MINI_MODEL];
export const KITTEN_VOICES = ["Bella", "Jasper", "Luna", "Bruno", "Rosie", "Hugo", "Kiki", "Leo"];
// Kitten TTS 2's English voices, as its config.json files describe them.
// Each size has its own set; Edith is in all three.
export const KITTEN2_VOICES = Object.freeze({
  Edith: "Elderly grandmother, soft",
  Eleanor: "Somber historian",
  Martha: "Weathered radio journalist",
  Serena: "Gentle yoga instructor",
  Iris: "Hushed museum guide",
  Grace: "Soothing nurse",
  Diana: "Stern military officer",
  Otis: "Rumbling blues musician",
  Vincent: "Hushed museum guide",
  Max: "Energetic sports announcer",
  Danny: "Cheerful podcast host",
  Frank: "Grizzled war veteran, gravelly",
});
const KITTEN2_NANO_VOICES = ["Edith", "Eleanor", "Martha", "Serena", "Iris", "Grace", "Otis", "Vincent", "Max", "Danny"];
export const KITTEN2_MODEL_VOICES = Object.freeze({
  [KITTEN2_PICO_MODEL]: ["Edith", "Eleanor", "Otis", "Frank"],
  [KITTEN2_NANO_MODEL]: KITTEN2_NANO_VOICES,
  [KITTEN2_MINI_MODEL]: ["Edith", "Eleanor", "Martha", "Serena", "Iris", "Grace", "Diana", "Otis", "Vincent", "Max", "Danny"],
});
export const KITTEN2_DEFAULT_VOICE = "Edith";

export function isKitten2(model) {
  return String(model || "").startsWith("KittenML/kitten-tts-2-");
}

// The voices of a Kitten model, its default voice, and its ONNX weights.
export function kittenVoicesFor(model) {
  return isKitten2(model) ? KITTEN2_MODEL_VOICES[model] || KITTEN2_NANO_VOICES : KITTEN_VOICES;
}

export function kittenDefaultVoice(model) {
  return isKitten2(model) ? KITTEN2_DEFAULT_VOICE : "Bella";
}

export function kittenDtypeFor(model) {
  return isKitten2(model) ? "int8" : "fp32";
}

// First-play download: model weights and voices from Hugging Face plus the
// on-device speech runtime (ONNX Runtime WASM + espeak-ng) Hear serves itself.
const RUNTIME_MB = 14;
const KOKORO_VOICE_MB = 0.5;
const KOKORO_WEIGHTS_MB = { q8: 92, uint8f16: 114, fp32: 326 };
// WebGPU additionally loads transformers.js and its WebGPU runtime.
const KOKORO_WEBGPU_EXTRA_MB = 23;
const KITTEN_WEIGHTS_MB = {
  "KittenML/kitten-tts-micro-0.8": 41,
  [KITTEN_08_NANO_MODEL]: 57,
  "KittenML/kitten-tts-mini-0.8": 78,
};
const KITTEN_VOICES_MB = 3.3;
// Kitten TTS 2, English, int8 model + voices + the pronunciation dictionary
// (g2p/cmu_misaki_us.json, 3.4 MB): Pico 8.0 + 2.1, Nano 17.4 + 5.2,
// Mini 82.7 + 5.7.
const KITTEN2_MB = {
  [KITTEN2_PICO_MODEL]: 13.5,
  [KITTEN2_NANO_MODEL]: 26,
  [KITTEN2_MINI_MODEL]: 92,
};

function kokoroSize(dtype, device = "wasm") {
  const weights = KOKORO_WEIGHTS_MB[device === "webgpu" ? "fp32" : dtype] || KOKORO_WEIGHTS_MB.q8;
  return Math.round(weights + KOKORO_VOICE_MB + RUNTIME_MB + (device === "webgpu" ? KOKORO_WEBGPU_EXTRA_MB : 0));
}

function kittenSize(model) {
  if (isKitten2(model)) return Math.round((KITTEN2_MB[model] || KITTEN2_MB[KITTEN2_NANO_MODEL]) + RUNTIME_MB);
  return Math.round((KITTEN_WEIGHTS_MB[model] || KITTEN_WEIGHTS_MB[KITTEN_08_NANO_MODEL]) + KITTEN_VOICES_MB + RUNTIME_MB);
}

export const SPEECH_ENGINES = Object.freeze([
  {
    id: "system",
    name: "System voice",
    detail: "Starts instantly with a voice already on this device.",
    defaultChoice: "system",
  },
  {
    id: "kitten",
    name: "Kitten",
    detail: "Small and quick. Clear, if a little synthetic.",
    defaultChoice: `kitten:${KITTEN_DEFAULT_MODEL}`,
  },
  {
    id: "kokoro",
    name: "Kokoro",
    detail: "The most natural voice. Best on recent devices.",
    defaultChoice: "kokoro:wasm:q8",
  },
]);

const KITTEN_VARIANTS = [
  [KITTEN2_PICO_MODEL, "Pico", "Kitten TTS 2 · 7M parameters · smallest · 4 voices"],
  [KITTEN2_NANO_MODEL, "Nano", "Kitten TTS 2 · 17M parameters · recommended"],
  [KITTEN2_MINI_MODEL, "Mini", "Kitten TTS 2 · 82M parameters · richest · slower"],
];

const KOKORO_VARIANTS = [
  ["wasm", "q8", "Standard", "Lightest on memory · best for phones"],
  ["wasm", "uint8f16", "Faster", "About twice as fast · best for computers"],
  ["wasm", "fp32", "Full precision", "Largest download"],
  ["webgpu", "fp32", "Graphics chip (WebGPU)", "Desktop browsers · experimental"],
];

export const SPEECH_MODEL_CHOICES = Object.freeze([
  {
    id: "system",
    engine: "system",
    name: "System voice",
    detail: "Installed on this device",
    repository: "Browser / operating-system voice",
    sizeMb: 0,
    backend: "system",
    device: "system",
    dtype: "native",
  },
  ...KITTEN_VARIANTS.map(([model, name, detail]) => ({
    id: `kitten:${model}`,
    engine: "kitten",
    name,
    detail,
    repository: model,
    sizeMb: kittenSize(model),
    backend: "kitten",
    device: "wasm",
    dtype: kittenDtypeFor(model),
    model,
  })),
  ...KOKORO_VARIANTS.map(([device, dtype, name, detail]) => ({
    id: `kokoro:${device}:${dtype}`,
    engine: "kokoro",
    name,
    detail,
    repository: KOKORO_MODEL,
    sizeMb: kokoroSize(dtype, device),
    backend: "kokoro",
    device,
    dtype,
    model: KOKORO_MODEL,
  })),
]);

// Phones and tablets (including iPadOS, which reports a Mac user agent).
export function prefersLowMemory(nav = globalThis.navigator) {
  if (!nav) return false;
  if (nav.userAgentData?.mobile) return true;
  const agent = nav.userAgent || "";
  return /iPhone|iPad|iPod|Android|Mobile/i.test(agent) || (/Macintosh/.test(agent) && nav.maxTouchPoints > 1);
}

export function defaultKokoroDtype(nav = globalThis.navigator) {
  return prefersLowMemory(nav) ? "q8" : "uint8f16";
}

export function getModelDownloadDetails({ backend, kokoroDevice = "wasm", kokoroDtype = "q8", kittenModel = KITTEN_DEFAULT_MODEL }) {
  if (backend === "kokoro") {
    const device = kokoroDevice === "webgpu" ? "webgpu" : "wasm";
    const dtype = device === "webgpu" ? "fp32" : (KOKORO_DTYPES.includes(kokoroDtype) ? kokoroDtype : "q8");
    return {
      model: KOKORO_MODEL,
      engineName: "Kokoro",
      label: `Kokoro 82M · ${dtype} · ${device === "webgpu" ? "WebGPU" : "WASM"}`,
      sizeMb: kokoroSize(dtype, device),
    };
  }

  const model = KITTEN_MODELS.includes(kittenModel) ? kittenModel : KITTEN_DEFAULT_MODEL;
  return {
    model,
    engineName: "Kitten",
    label: `Kitten ${model.split("/").pop()} · ${kittenDtypeFor(model)} · WASM`,
    sizeMb: kittenSize(model),
  };
}

export function formatMegabytes(value) {
  return `${Math.max(0, Math.round(Number(value) || 0)).toLocaleString()} MB`;
}
