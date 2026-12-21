import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MisakiLexicon, START_CONTEXT, applyStress, nextContext } from "../misaki-en.js";
import { Kitten2Runtime } from "../kitten2-runtime.js";

const data = JSON.parse(readFileSync(new URL("../g2p/misaki-us.json", import.meta.url), "utf8"));
const misaki = new MisakiLexicon(data);
const beforeVowel = { futureVowel: true, futureTo: false };
const beforeConsonant = { futureVowel: false, futureTo: false };

function runtime() {
  const kitten = new Kitten2Runtime({ model: "KittenML/kitten-tts-2-nano" });
  kitten.config = { phonemizer: "v1", voices: { en: [] } };
  // CMUdict as the fallback: every word stressed, as in the model repository.
  kitten.lexicon = { zeno: "zˈinO", for: "fˈɔɹ", my: "mˈI", to: "tˈu", his: "hˈɪz" };
  kitten.useMisaki(data);
  kitten.espeak = async () => "kwˈɪks";
  return kitten;
}

describe("misaki's English lexicon", () => {
  it("leaves function words unstressed in the middle of a sentence", () => {
    expect(misaki.word("for", beforeConsonant)).toBe("fɔɹ");
    expect(misaki.word("my", beforeConsonant)).toBe("mI");
    expect(misaki.word("his", beforeVowel)).toBe("hɪz");
    // ...and stresses them before a pause ("what is it for?")
    expect(misaki.word("my", START_CONTEXT)).toBe("mˈI");
  });

  it("takes 'to', 'the' and 'used' from the sound that follows", () => {
    expect(misaki.word("to", beforeConsonant)).toBe("tə");
    expect(misaki.word("to", beforeVowel)).toBe("tʊ");
    expect(misaki.word("to", START_CONTEXT)).toBe("tu");
    expect(misaki.word("the", beforeConsonant)).toBe("ðə");
    expect(misaki.word("the", beforeVowel)).toBe("ði");
    expect(misaki.word("used", { futureVowel: false, futureTo: true })).toBe("jˈust");
    expect(misaki.word("used", beforeConsonant)).toBe("jˈuzd");
  });

  it("gives a capitalised function word a secondary stress", () => {
    expect(misaki.word("He", beforeConsonant)).toBe("hˌi");
    expect(misaki.word("I", beforeConsonant)).toBe("ˌI");
  });

  it("builds plurals, past tenses and -ing forms from known stems", () => {
    expect(misaki.word("apologises", beforeConsonant)).toMatch(/ᵻz$/);
    expect(misaki.word("unknownword", beforeConsonant)).toBeNull();
    expect(applyStress("hi", 0.5)).toBe("hˌi");
    expect(applyStress("ˈæt", -1)).toBe("ˌæt");
  });

  it("joins hyphenated words and keeps one main stress", () => {
    const ps = misaki.compound("well-known", beforeConsonant);
    expect(ps).toBe("wˌɛlnˈOn");
  });

  it("tracks whether the next word starts with a vowel", () => {
    expect(nextContext(START_CONTEXT, "ˈæpᵊl", "apple").futureVowel).toBe(true);
    expect(nextContext(START_CONTEXT, "kˈæt", "cat").futureVowel).toBe(false);
    expect(nextContext(beforeVowel, ",", ",").futureVowel).toBe(null);
    expect(nextContext(beforeVowel, "“", "“").futureVowel).toBe(true);
    expect(nextContext(START_CONTEXT, "tə", "to").futureTo).toBe(true);
  });
});

describe("Kitten TTS 2 with misaki", () => {
  it("reads the Zeno preface sentence as misaki does, not with every word stressed", async () => {
    expect(await runtime().phonemes("I must apologise for having persuaded my patient to write his autobiography."))
      .toBe("ˌI mˈʌst əpˈɑləʤˌIz fɔɹ hˈævɪŋ pəɹswˈAdᵻd mI pˈAʃənt tə ɹˈIt hɪz ˌɔTəbˌIˈɑɡɹəfi.");
  });

  it("chooses 'the' and 'to' across punctuation and quotes", async () => {
    // misaki's vowel set has no ɐ, so it says "tə ɐn" too.
    expect(await runtime().phonemes("He gave it to an old man, the end.")).toBe("hˌi ɡˈAv ɪt tə ɐn ˈOld mˈæn, ði ˈɛnd.");
    expect(await runtime().phonemes("He went to each.")).toBe("hˌi wˈɛnt tʊ ˈiʧ.");
    expect(await runtime().phonemes("It was given to “the end”.")).toBe("ˌɪt wʌz ɡˈɪvən tə “ði ˈɛnd”.");
  });

  it("falls back to CMUdict for names misaki lacks, and to espeak after that", async () => {
    expect(await runtime().phonemes("Zeno wrote to Qwzx.")).toBe("zˈinO ɹˈOt tə kwˈɪks.");
  });
});
