import { describe, expect, it } from "vitest";
import { prepareSupertonicText } from "../supertonic-runtime.js";

describe("prepareSupertonicText", () => {
  it("wraps English text in language tags and ends it with punctuation", () => {
    expect(prepareSupertonicText("Hello there")).toBe("<en>Hello there.</en>");
    expect(prepareSupertonicText("Is it?")).toBe("<en>Is it?</en>");
  });

  it("normalises dashes, curly quotes, symbols and spacing like Supertone's sample code", () => {
    expect(prepareSupertonicText("It’s “fine” — mostly ,ok")).toBe("<en>It's \"fine\" - mostly,ok.</en>");
    expect(prepareSupertonicText("mail me @ home [1] e.g., now")).toBe("<en>mail me at home 1 for example, now.</en>");
  });
});
