import { KittenWasm, KokoroWasm, SupertonicWasm } from "../tts-backends.js";
import { KITTEN_DEFAULT_MODEL, KOKORO_MODEL } from "../app-config.js";
import { buildStitchedWav } from "../neural-audio.js";

const ENGINES = [
  { id: "kitten-nano", label: "Kitten Nano 0.8 (15M)", make: (cb) => new KittenWasm(cb, { model: KITTEN_DEFAULT_MODEL }), voice: "Bella" },
  { id: "kitten-mini", label: "Kitten Mini 0.8 (80M)", make: (cb) => new KittenWasm(cb, { model: "KittenML/kitten-tts-mini-0.8" }), voice: "Bella" },
  { id: "kokoro-q8", label: "Kokoro 82M q8", make: (cb) => new KokoroWasm(cb, { model: KOKORO_MODEL, dtype: "q8" }), voice: "af_heart" },
  { id: "kokoro-uint8f16", label: "Kokoro 82M uint8f16", make: (cb) => new KokoroWasm(cb, { model: KOKORO_MODEL, dtype: "uint8f16" }), voice: "af_heart" },
  { id: "supertonic-int8-5", label: "Supertonic 3 int8 · 5 steps", make: (cb) => new SupertonicWasm(cb, { model: "soniqo/Supertonic-3-ONNX-INT8", steps: 5 }), voice: "F1" },
  { id: "supertonic-int8-8", label: "Supertonic 3 int8 · 8 steps", make: (cb) => new SupertonicWasm(cb, { model: "soniqo/Supertonic-3-ONNX-INT8", steps: 8 }), voice: "F1" },
  { id: "supertonic-fp32-8", label: "Supertonic 3 fp32 · 8 steps (≈400 MB)", make: (cb) => new SupertonicWasm(cb, { model: "Supertone/supertonic-3", steps: 8 }), voice: "F1" },
];

const $ = (selector) => document.querySelector(selector);
const params = new URLSearchParams(location.search);
const preselected = new Set((params.get("engines") || "kitten-nano,kitten-mini,kokoro-q8,supertonic-int8-5").split(","));
for (const engine of ENGINES) {
  const label = document.createElement("label");
  label.innerHTML = `<input type="checkbox" value="${engine.id}"${preselected.has(engine.id) ? " checked" : ""}> ${engine.label}`;
  $("#engines").append(label);
}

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

async function runEngine(engine, parts) {
  const row = document.createElement("tr");
  cell(row, engine.label, "");
  $("#rows").append(row);
  const result = { id: engine.id, label: engine.label };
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
    const loadStarted = performance.now();
    await backend.load();
    result.loadSeconds = (performance.now() - loadStarted) / 1000;
    cell(row, result.loadSeconds.toFixed(1));
    const pieces = [];
    let generation = 0;
    let audio = 0;
    let sampleRate = 24_000;
    for (const [index, sentence] of parts.entries()) {
      $("#status").textContent = `${engine.label} · sentence ${index + 1}/${parts.length}`;
      const started = performance.now();
      const output = await backend.synthesize(sentence, { voice: engine.voice });
      const seconds = (performance.now() - started) / 1000;
      if (index === 0) result.firstSentenceSeconds = seconds;
      generation += seconds;
      audio += output.duration;
      sampleRate = output.sampleRate;
      pieces.push({ samples: output.samples, pauseSamples: output.sampleRate * 0.25 });
    }
    result.audioSeconds = audio;
    result.generationSeconds = generation;
    result.rtf = generation / audio;
    result.sampleRate = sampleRate;
    cell(row, result.firstSentenceSeconds.toFixed(2));
    cell(row, audio.toFixed(1));
    cell(row, generation.toFixed(1));
    cell(row, result.rtf.toFixed(2));
    const player = document.createElement("audio");
    player.controls = true;
    const wav = new Blob([buildStitchedWav(pieces, sampleRate).buffer], { type: "audio/wav" });
    window.hearLab.wavs[engine.id] = wav;
    player.src = URL.createObjectURL(wav);
    cell(row, "", "").append(player);
  } catch (error) {
    result.error = error.message || String(error);
    cell(row, `Failed: ${result.error}`, "fail").colSpan = 6;
  } finally {
    await backend?.dispose?.();
  }
  window.hearLab.results.push(result);
  return result;
}

$("#run").addEventListener("click", async () => {
  const chosen = [...document.querySelectorAll("#engines input:checked")].map((input) => ENGINES.find((engine) => engine.id === input.value));
  const parts = sentences($("#passage").value);
  $("#run").disabled = true;
  window.hearLab.running = true;
  for (const engine of chosen) await runEngine(engine, parts);
  window.hearLab.running = false;
  $("#run").disabled = false;
  $("#status").textContent = `Done · ${navigator.hardwareConcurrency || "?"} cores · crossOriginIsolated ${self.crossOriginIsolated}`;
});

if (params.get("autorun") === "1") $("#run").click();
