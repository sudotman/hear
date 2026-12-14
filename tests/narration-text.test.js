import { describe, expect, it } from "vitest";
import { locateSentence, segmentNarrationSentences } from "../narration-text.js";

describe("segmentNarrationSentences", () => {
  it("keeps a person's initials with the surrounding sentence", () => {
    expect(segmentNarrationSentences(
      "V. P. Menon was an Indian civil servant. He later became a constitutional adviser.",
      "en",
    )).toEqual([
      "V. P. Menon was an Indian civil servant.",
      "He later became a constitutional adviser.",
    ]);
  });

  it("keeps titles and longer initial sequences together", () => {
    expect(segmentNarrationSentences(
      "Dr. A. P. J. Abdul Kalam met V. P. Menon. Their work continued.",
      "en",
    )).toEqual([
      "Dr. A. P. J. Abdul Kalam met V. P. Menon.",
      "Their work continued.",
    ]);
  });
});

describe("locateSentence", () => {
  it("maps every sentence of a paragraph back onto its text in order", () => {
    const text = "It rained. It rained.  Then Dr. Watson arrived, wet through.";
    let from = 0;
    const ranges = segmentNarrationSentences(text, "en").map((sentence) => {
      const range = locateSentence(text, sentence, from);
      from = range.end;
      return text.slice(range.start, range.end);
    });
    expect(ranges).toEqual(["It rained.", "It rained.", "Then Dr. Watson arrived, wet through."]);
  });

  it("ignores the pause added after an unpunctuated verse line", () => {
    const text = "The sea is calm tonight\nThe tide is full";
    expect(locateSentence(text, "The sea is calm tonight .")).toEqual({ start: 0, end: 23 });
  });

  it("returns null for text that is not on the page", () => {
    expect(locateSentence("Shown text.", "Something else.")).toBeNull();
  });
});
