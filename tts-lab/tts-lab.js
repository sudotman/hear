import { Kitten2Wasm, KittenWasm, KokoroWasm } from "../tts-backends.js";
import { KITTEN_DEFAULT_MODEL, KITTEN_VOICES, KOKORO_MODEL } from "../app-config.js";
import { buildStitchedWav } from "../neural-audio.js";

const KITTEN2_VOICES = ["Eleanor", "Martha", "Serena", "Iris", "Grace", "Edith", "Otis", "Vincent", "Max", "Danny"];
const KOKORO_VOICES = ["af_heart", "af_bella", "bf_emma", "bm_fable", "am_michael"];

const ENGINES = [
  { id: "kitten-nano", label: "Kitten Nano 0.8 (15M)", make: (cb) => new KittenWasm(cb, { model: KITTEN_DEFAULT_MODEL }), voices: KITTEN_VOICES },
  { id: "kitten-mini", label: "Kitten Mini 0.8 (80M)", make: (cb) => new KittenWasm(cb, { model: "KittenML/kitten-tts-mini-0.8" }), voices: KITTEN_VOICES },
  { id: "kitten2-nano", label: "Kitten TTS 2 Nano int8 (17M)", make: (cb) => new Kitten2Wasm(cb, { model: "KittenML/kitten-tts-2-nano" }), voices: KITTEN2_VOICES },
  { id: "kitten2-nano-int4", label: "Kitten TTS 2 Nano int4", make: (cb) => new Kitten2Wasm(cb, { model: "KittenML/kitten-tts-2-nano", dtype: "int4" }), voices: KITTEN2_VOICES },
  { id: "kitten2-mini", label: "Kitten TTS 2 Mini int8 (82M)", make: (cb) => new Kitten2Wasm(cb, { model: "KittenML/kitten-tts-2-mini" }), voices: [...KITTEN2_VOICES.slice(0, 6), "Diana", ...KITTEN2_VOICES.slice(6)] },
  { id: "kokoro-q8", label: "Kokoro 82M q8", make: (cb) => new KokoroWasm(cb, { model: KOKORO_MODEL, dtype: "q8" }), voices: KOKORO_VOICES },
  { id: "kokoro-uint8f16", label: "Kokoro 82M uint8f16", make: (cb) => new KokoroWasm(cb, { model: KOKORO_MODEL, dtype: "uint8f16" }), voices: KOKORO_VOICES },
];

const $ = (selector) => document.querySelector(selector);
const params = new URLSearchParams(location.search);
const preselected = new Set((params.get("engines") || "kitten-nano,kitten2-nano,kitten2-mini,kokoro-q8").split(","));
for (const engine of ENGINES) {
  const label = document.createElement("label");
  label.innerHTML = `<input type="checkbox" value="${engine.id}"${preselected.has(engine.id) ? " checked" : ""}> ${engine.label}`;
  $("#engines").append(label);
}
$("#all-voices").checked = params.get("voices") === "1";

// Results stay on window for remote inspection (Web Inspector, automation).
window.hearLab = { results: [], wavs: {}, running: false };

function sentences(text) {
  return text.match(/[^.!?]+[.!?]+["')\]]*\s*/g)?.map((part) => part.trim()).filter(Boolean) || [text];
}

function cell(row, value, className = "num") {
  const td = document.createElement("td");
  td.className = className;
  td.textContent = value;
  row.append(td);
  return td;
}

// One row: a voice of an engine reading `parts`, one sentence at a time.
async function runVoice(engine, backend, voice, parts, loadSeconds) {
  const row = document.createElement("tr");
  cell(row, `${engine.label} · ${voice}`, "");
  $("#rows").append(row);
  const result = { id: `${engine.id}:${voice}`, engine: engine.id, voice, label: engine.label, loadSeconds };
  try {
    const pieces = [];
    let generation = 0;
    let audio = 0;
    let sampleRate = 24_000;
    for (const [index, sentence] of parts.entries()) {
      $("#status").textContent = `${engine.label} · ${voice} · sentence ${index + 1}/${parts.length}`;
      const started = performance.now();
      const output = await backend.synthesize(sentence, { voice });
      const seconds = (performance.now() - started) / 1000;
      if (index === 0) result.firstSentenceSeconds = seconds;
      generation += seconds;
      audio += output.duration;
      sampleRate = output.sampleRate;
      pieces.push({ samples: output.samples, pauseSamples: output.sampleRate * 0.25 });
    }
    Object.assign(result, { audioSeconds: audio, generationSeconds: generation, rtf: generation / audio, sampleRate });
    cell(row, loadSeconds == null ? "" : loadSeconds.toFixed(1));
    cell(row, result.firstSentenceSeconds.toFixed(2));
    cell(row, audio.toFixed(1));
    cell(row, generation.toFixed(1));
    cell(row, result.rtf.toFixed(2));
    const wav = new Blob([buildStitchedWav(pieces, sampleRate).buffer], { type: "audio/wav" });
    window.hearLab.wavs[result.id] = wav;
    const player = document.createElement("audio");
    player.controls = true;
    player.src = URL.createObjectURL(wav);
    cell(row, "", "").append(player);
  } catch (error) {
    result.error = error.message || String(error);
    cell(row, `Failed: ${result.error}`, "fail").colSpan = 6;
  }
  window.hearLab.results.push(result);
}

async function runEngine(engine, parts, voices) {
  let backend;
  try {
    $("#status").textContent = `Loading ${engine.label}…`;
    backend = engine.make({
      onProgress: (progress) => {
        if (progress.status === "progress" && Number.isFinite(progress.progress)) {
          $("#status").textContent = `Downloading ${engine.label} · ${Math.round(progress.progress)}%`;
        }
      },
    });
    const started = performance.now();
    await backend.load();
    const loadSeconds = (performance.now() - started) / 1000;
    for (const [index, voice] of voices.entries()) await runVoice(engine, backend, voice, parts, index === 0 ? loadSeconds : null);
  } catch (error) {
    const row = document.createElement("tr");
    cell(row, engine.label, "");
    cell(row, `Failed to load: ${error.message || error}`, "fail").colSpan = 6;
    $("#rows").append(row);
    window.hearLab.results.push({ id: engine.id, label: engine.label, error: error.message || String(error) });
  } finally {
    await backend?.dispose?.();
  }
}

$("#run").addEventListener("click", async () => {
  const chosen = [...document.querySelectorAll("#engines input:checked")].map((input) => ENGINES.find((engine) => engine.id === input.value));
  const allVoices = $("#all-voices").checked;
  const parts = sentences($("#passage").value);
  $("#run").disabled = true;
  window.hearLab.running = true;
  for (const engine of chosen) {
    // Voice comparison reads the opening two sentences with every voice;
    // otherwise the engine's first voice reads the whole passage.
    await runEngine(engine, allVoices ? parts.slice(0, 2) : parts, allVoices ? engine.voices : engine.voices.slice(0, 1));
  }
  window.hearLab.running = false;
  $("#run").disabled = false;
  $("#status").textContent = `Done · ${navigator.hardwareConcurrency || "?"} cores · crossOriginIsolated ${self.crossOriginIsolated}`;
});

if (params.get("autorun") === "1") $("#run").click();
