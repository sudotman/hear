const PROTECTED_PERIOD = "\uE000";

function splitLongText(text, maxLength = 320) {
  if (text.length <= maxLength) return [text];

  const pieces = [];
  let remainder = text;

  while (remainder.length > maxLength) {
    const window = remainder.slice(0, maxLength + 1);
    const breakAt = Math.max(
      window.lastIndexOf("; "),
      window.lastIndexOf(": "),
      window.lastIndexOf(", "),
      window.lastIndexOf(" "),
    );
    const index = breakAt > maxLength * 0.55 ? breakAt + 1 : maxLength;
    pieces.push(remainder.slice(0, index).trim());
    remainder = remainder.slice(index).trim();
  }

  if (remainder) pieces.push(remainder);
  return pieces;
}

function protectNameAbbreviations(text) {
  return text
    .replace(
      /\b(?:[\p{Lu}]\.\s*){2,}(?=[\p{Lu}][\p{L}\p{M}'’\-]*)/gu,
      (initials) => initials.replaceAll(".", PROTECTED_PERIOD),
    )
    .replace(
      /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St)\.(?=\s+[\p{Lu}])/gu,
      (title) => title.replace(".", PROTECTED_PERIOD),
    );
}

function restoreNameAbbreviations(text) {
  return text.replaceAll(PROTECTED_PERIOD, ".");
}

export function segmentNarrationSentences(text, lang) {
  const protectedText = protectNameAbbreviations(text);
  let sentences;

  if ("Segmenter" in Intl) {
    try {
      const segmenter = new Intl.Segmenter(lang, { granularity: "sentence" });
      sentences = [...segmenter.segment(protectedText)]
        .map(({ segment }) => restoreNameAbbreviations(segment).trim())
        .filter(Boolean);
    } catch {
      sentences = null;
    }
  }

  if (!sentences?.length) {
    sentences = protectedText
      .match(/[^.!?]+(?:[.!?]+[”’"']?|$)/g)
      ?.map((item) => restoreNameAbbreviations(item).trim())
      .filter(Boolean) || [text];
  }

  return sentences.flatMap((sentence) => splitLongText(sentence));
}

// Where a narrated sentence sits in its paragraph's displayed text, searching
// forward from `from` so repeated sentences map in order. Verse lines may have
// had " ." added for a pause; that is not on the page. Returns null when the
// sentence cannot be found, so the reader falls back to the whole paragraph.
export function locateSentence(blockText, sentence, from = 0) {
  for (const needle of [sentence, sentence.replace(/\s+\.$/, "")]) {
    if (!needle) continue;
    const start = blockText.indexOf(needle, from);
    if (start >= 0) return { start, end: start + needle.length };
  }
  return null;
}

export function countWords(text) {
  return String(text || "").match(/[\p{L}\p{N}]+(?:[’'-][\p{L}\p{N}]+)*/gu)?.length || 1;
}

// Web text without citation markers and the gaps they leave.
export function cleanText(value) {
  return String(value || "")
    .replace(/\[[\d\s,–—-]+\]/g, "")
    .replace(/\[(?:citation needed|clarification needed|when\?|where\?|who\?)\]/gi, "")
    // Brackets emptied by removing pronunciation guides: "( , )", "(UK: , US: )".
    .replace(/\s*\((?:\s*[\p{L}.]+\s*:)?(?:\s*[,;]\s*(?:[\p{L}.]+\s*:)?)*\s*\)/gu, "")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/[\t\n\r ]+/g, " ")
    .replace(/\s+([’'])\s+/g, "$1")
    .trim();
}
