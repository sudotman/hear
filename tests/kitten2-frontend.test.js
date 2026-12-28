import { describe, expect, it } from "vitest";
import { Kitten2Runtime } from "../kitten2-runtime.js";

function runtime(phonemizer = "v1") {
  const kitten = new Kitten2Runtime({ model: "KittenML/kitten-tts-2-nano" });
  kitten.config = { phonemizer, voices: { en: [] } };
  kitten.lexicon = { ada: "ˈAdə", lovelace: "lˈʌvlˌAs", was: "wʌz", a: "ə", the: "ðə", engine: "ˈɛnʤᵊn", cat: "kˈæt" };
  kitten.vocab = new Map([..."ˈAdəlʌvsˌwzðɛnʤᵊ ,.!?kæt"].map((symbol, index) => [symbol, index + 11]));
  return kitten;
}

describe("Kitten TTS 2 frontend", () => {
  it("spells known words from the lexicon and keeps punctuation attached", async () => {
    expect(await runtime().phonemes("Ada Lovelace was a cat.")).toBe("ˈAdə lˈʌvlˌAs wʌz ə kˈæt.");
  });

  it("adds misaki's possessive ending", async () => {
    expect(await runtime().phonemes("The cat's engine!")).toBe("ðə kˈæts ˈɛnʤᵊn!");
  });

  it("writes quotation marks as misaki's curly quotes, so quoted words are spoken", async () => {
    expect(await runtime().phonemes('The cat was "a cat".')).toBe("ðə kˈæt wʌz “ə kˈæt”.");
    expect(await runtime().phonemes("The cat was “a cat”.")).toBe("ðə kˈæt wʌz “ə kˈæt”.");
    expect(await runtime().phonemes("The cat was 'a cat'.")).toBe("ðə kˈæt wʌz ə kˈæt.");
    expect(await runtime().phonemes("A cat (the engine).")).toBe("ə kˈæt (ðə ˈɛnʤᵊn).");
  });

  it("sends unknown words to espeak and maps them onto misaki letters", async () => {
    const spoken = await runtime().phonemes("Babbage joined.");
    expect(spoken).toMatch(/ʤ/);
    expect(spoken).not.toMatch(/dʒ|ɔɪ|ɾ|ː/);
    expect(spoken.endsWith(".")).toBe(true);
  });
});

describe("Kitten TTS 2 short inputs", () => {
  // A fake model that records its input and gives every token 2 frames of
  // 600 samples, each holding (its index + 1) / 1000, except a silent pause
  // on the full stop and space that end the lead-in.
  async function synthesize(text) {
    const kitten = runtime();
    kitten.lexicon = { ...kitten.lexicon, the: "ðə", room: "ɹˈum", was: "wʌz", quiet: "kwˈIət", and: "ænd", evening: "ˈivnɪŋ", light: "lˈIt", fell: "fˈɛl", softly: "sˈɔftli", across: "əkɹˈɔs", open: "ˈOpən", pages: "pˈAʤᵻz", of: "ʌv", book: "bˈʊk" };
    const rows = 400;
    const width = 4;
    const data = new Float32Array(rows * width);
    for (let row = 0; row < rows; row += 1) data.fill(row, row * width, (row + 1) * width);
    kitten.config.voices.en = [{ key: "cat", name: "Cat" }];
    kitten.voiceKeys = { cat: "cat" };
    kitten.voices = { cat: { shape: [rows, width], data } };
    const calls = [];
    kitten.session = {
      outputNames: ["waveform", "durations"],
      async run({ input_ids: ids, style }) {
        const count = ids.dims[1];
        calls.push({ row: style.data[0], count });
        const wave = new Float32Array(count * 2 * 600);
        const pause = kitten.contextLead ? kitten.tokens(`${kitten.contextLead}. `).length - 3 : -1;
        for (let token = 0; token < count; token += 1) {
          if (token !== pause && token !== pause - 1) wave.fill((token + 1) / 1000, token * 1200, (token + 1) * 1200);
        }
        return { waveform: { data: wave }, durations: { data: new Array(count).fill(2) } };
      },
    };
    const { audio } = await kitten.generate(text, { voice: "Cat" });
    return { calls, audio, own: kitten.tokens(await kitten.phonemes(text)).length };
  }

  it("reads a short sentence after a lead-in and keeps only its own audio", async () => {
    const { calls, audio, own } = await synthesize("A cat.");
    expect(calls).toHaveLength(1);
    expect(calls[0].count).toBeGreaterThan(60);
    expect(calls[0].row).toBe(calls[0].count - 1);
    // It starts in the pause after the lead-in, then its own first token.
    const lead = calls[0].count - own;
    expect(audio.slice(0, 2400).every((sample) => sample === 0)).toBe(true);
    expect(Math.round(audio[2400 + 600] * 1000)).toBe(lead + 2);
  });

  it("reads a long sentence on its own", async () => {
    const text = "Ada Lovelace was a cat, ".repeat(6).trim();
    const { calls, own } = await synthesize(text);
    expect(calls).toEqual([{ row: own - 1, count: own }]);
  });
});
