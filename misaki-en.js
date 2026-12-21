// The lexicon stage of misaki's English G2P (hexgrad/misaki 0.9.4, en.py,
// Apache-2.0), which is how Kitten TTS 2 phonemised its training text. Its
// gold and silver dictionaries (g2p/misaki-us.json) leave function words
// unstressed ("for" fɔɹ, "my" mI, "his" hɪz) and its rules pick a form from
// the next word ("to" tə/tʊ, "the" ðə/ði). CMUdict stresses every word, which
// made the model lean on "for", "to" and "my" in the middle of a sentence.
//
// misaki also runs spaCy's tagger; there is none here, so entries that
// depend on a part-of-speech tag use their DEFAULT form, "a" is read as the
// article and "I" as the pronoun. Everything else follows en.py.

const PRIMARY = "ˈ";
const SECONDARY = "ˌ";
const STRESSES = new Set([PRIMARY, SECONDARY]);
export const VOWELS = new Set("AIOQWYaiuæɑɒɔəɛɜɪʊʌᵻ");
export const CONSONANTS = new Set("bdfhjklmnpstvwzðŋɡɹɾʃʒʤʧθ");
export const NON_QUOTE_PUNCTS = new Set(";:,.!?—…");
const DIPHTHONGS = new Set("AIOQWYʤʧ");
const US_TAUS = new Set("AIOWYiuæɑəɛɪɹʊʌ");
const SUBTOKEN_JUNKS = new Set("',-._‘’/");
const LEXICON_WORD = /^[A-Za-z'-]+$/;

const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const isLower = (word) => word === word.toLowerCase();
const isUpper = (word) => word === word.toUpperCase();
const capitalize = (word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
const isAlpha = (word) => /^[A-Za-z]+$/.test(word);

export function applyStress(ps, stress) {
  if (ps == null || stress == null) return ps;
  const hasAny = [...ps].some((symbol) => STRESSES.has(symbol));
  const hasVowel = [...ps].some((symbol) => VOWELS.has(symbol));
  // Moves each stress mark to just before the vowel it belongs to.
  const restress = (value) => {
    const symbols = [...value];
    const placed = symbols.map((symbol, index) => {
      if (!STRESSES.has(symbol)) return [index, symbol];
      const vowel = symbols.findIndex((other, at) => at >= index && VOWELS.has(other));
      return [vowel - 0.5, symbol];
    });
    return placed.sort((a, b) => a[0] - b[0]).map(([, symbol]) => symbol).join("");
  };
  if (stress < -1) return ps.replaceAll(PRIMARY, "").replaceAll(SECONDARY, "");
  if (stress === -1 || ((stress === 0 || stress === -0.5) && ps.includes(PRIMARY))) {
    return ps.replaceAll(SECONDARY, "").replaceAll(PRIMARY, SECONDARY);
  }
  if ((stress === 0 || stress === 0.5 || stress === 1) && !hasAny) return hasVowel ? restress(SECONDARY + ps) : ps;
  if (stress >= 1 && !ps.includes(PRIMARY) && ps.includes(SECONDARY)) return ps.replaceAll(SECONDARY, PRIMARY);
  if (stress > 1 && !hasAny) return hasVowel ? restress(PRIMARY + ps) : ps;
  return ps;
}

export function stressWeight(ps) {
  let weight = 0;
  for (const symbol of ps || "") weight += DIPHTHONGS.has(symbol) ? 2 : 1;
  return weight;
}

// misaki's TokenContext after a token: whether the next sound is a vowel
// (null at punctuation), and whether that token was "to".
export function nextContext(context, ps, text) {
  let futureVowel = context.futureVowel;
  for (const symbol of ps || "") {
    if (NON_QUOTE_PUNCTS.has(symbol)) {
      futureVowel = null;
      break;
    }
    if (VOWELS.has(symbol) || CONSONANTS.has(symbol)) {
      futureVowel = VOWELS.has(symbol);
      break;
    }
  }
  return { futureVowel, futureTo: text === "to" || text === "To" || text === "TO" };
}

export const START_CONTEXT = Object.freeze({ futureVowel: null, futureTo: false });

export class MisakiLexicon {
  constructor({ gold, silver }) {
    this.gold = gold;
    this.silver = silver;
  }

  // Lexicon.grow_dictionary: lowercase keys also answer Capitalised, and
  // Capitalised keys answer lowercase; the dictionary's own keys win.
  entry(table, word) {
    if (has(table, word)) return table[word];
    if (word.length < 2) return undefined;
    const lower = word.toLowerCase();
    if (word === capitalize(word) && lower !== word && has(table, lower)) return table[lower];
    if (word === lower && capitalize(word) !== word && has(table, capitalize(word))) return table[capitalize(word)];
    return undefined;
  }

  inGold(word) {
    return this.entry(this.gold, word) !== undefined;
  }

  inSilver(word) {
    return this.entry(this.silver, word) !== undefined;
  }

  getNNP(word) {
    const letters = [...word].filter((symbol) => /[A-Za-z]/.test(symbol)).map((symbol) => this.entry(this.gold, symbol.toUpperCase()));
    if (!letters.length || letters.some((value) => typeof value !== "string")) return null;
    const ps = applyStress(letters.join(""), 0);
    const at = ps.lastIndexOf(SECONDARY);
    return at < 0 ? ps : ps.slice(0, at) + PRIMARY + ps.slice(at + 1);
  }

  specialCase(word, stress, context) {
    if (word === "a" || word === "A") return "ɐ";
    if (word === "am" || word === "Am" || word === "AM") {
      if (context.futureVowel === null || word !== "am" || (stress && stress > 0)) return this.entry(this.gold, "am");
      return "ɐm";
    }
    if (word === "an" || word === "An" || word === "AN") return "ɐn";
    if (word === "I") return `${SECONDARY}I`;
    if (word === "to" || word === "To" || word === "TO") {
      if (context.futureVowel === null) return this.entry(this.gold, "to");
      return context.futureVowel ? "tʊ" : "tə";
    }
    if (word === "in" || word === "In" || word === "IN") return (context.futureVowel === null ? PRIMARY : "") + "ɪn";
    if (word === "the" || word === "The" || word === "THE") return context.futureVowel === true ? "ði" : "ðə";
    if (/^vs\.?$/i.test(word)) return this.lookup("versus", null, context);
    if (word === "used" || word === "Used" || word === "USED") {
      const used = this.entry(this.gold, "used");
      return context.futureTo ? used.VBD : used.DEFAULT;
    }
    return null;
  }

  isKnown(word) {
    if (this.inGold(word) || this.inSilver(word)) return true;
    if (!isAlpha(word)) return false;
    if (word.length === 1) return true;
    if (isUpper(word) && this.inGold(word.toLowerCase())) return true;
    return word.slice(1) === word.slice(1).toUpperCase();
  }

  lookup(word, stress, context) {
    let key = word;
    if (isUpper(key) && !this.inGold(key)) key = key.toLowerCase();
    let ps = this.entry(this.gold, key);
    if (ps === undefined) ps = this.entry(this.silver, key);
    if (ps && typeof ps === "object") {
      ps = context && context.futureVowel === null && has(ps, "None") ? ps.None : ps.DEFAULT;
    }
    if (ps == null) {
      // misaki spells an all-capitals word it does not know ("NATO" as
      // N-A-T-O); Hear tries CMUdict first, since books set names and
      // headings in capitals.
      if (isUpper(word) && this.fallbackKnows?.(key)) return null;
      return this.getNNP(key);
    }
    return applyStress(ps, stress);
  }

  plural(stem) {
    if (!stem) return null;
    if (/[ptkfθ]$/.test(stem)) return `${stem}s`;
    if (/[szʃʒʧʤ]$/.test(stem)) return `${stem}ᵻz`;
    return `${stem}z`;
  }

  stemS(word, stress, context) {
    if (word.length < 3 || !word.endsWith("s")) return null;
    let stem;
    if (!word.endsWith("ss") && this.isKnown(word.slice(0, -1))) stem = word.slice(0, -1);
    else if ((word.endsWith("'s") || (word.length > 4 && word.endsWith("es") && !word.endsWith("ies"))) && this.isKnown(word.slice(0, -2))) stem = word.slice(0, -2);
    else if (word.length > 4 && word.endsWith("ies") && this.isKnown(`${word.slice(0, -3)}y`)) stem = `${word.slice(0, -3)}y`;
    else return null;
    return this.plural(this.lookup(stem, stress, context));
  }

  past(stem) {
    if (!stem) return null;
    if (/[pkfθʃsʧ]$/.test(stem)) return `${stem}t`;
    if (stem.endsWith("d")) return `${stem}ᵻd`;
    if (!stem.endsWith("t")) return `${stem}d`;
    if (stem.length < 2) return `${stem}ɪd`;
    if (US_TAUS.has(stem.at(-2))) return `${stem.slice(0, -1)}ɾᵻd`;
    return `${stem}ᵻd`;
  }

  stemEd(word, stress, context) {
    if (word.length < 4 || !word.endsWith("d")) return null;
    let stem;
    if (!word.endsWith("dd") && this.isKnown(word.slice(0, -1))) stem = word.slice(0, -1);
    else if (word.length > 4 && word.endsWith("ed") && !word.endsWith("eed") && this.isKnown(word.slice(0, -2))) stem = word.slice(0, -2);
    else return null;
    return this.past(this.lookup(stem, stress, context));
  }

  progressive(stem) {
    if (!stem) return null;
    if (stem.length > 1 && stem.endsWith("t") && US_TAUS.has(stem.at(-2))) return `${stem.slice(0, -1)}ɾɪŋ`;
    return `${stem}ɪŋ`;
  }

  stemIng(word, stress, context) {
    if (word.length < 5 || !word.endsWith("ing")) return null;
    let stem;
    if (word.length > 5 && this.isKnown(word.slice(0, -3))) stem = word.slice(0, -3);
    else if (this.isKnown(`${word.slice(0, -3)}e`)) stem = `${word.slice(0, -3)}e`;
    else if (word.length > 5 && /([bcdgklmnprstvxz])\1ing$|cking$/.test(word) && this.isKnown(word.slice(0, -4))) stem = word.slice(0, -4);
    else return null;
    return this.progressive(this.lookup(stem, stress, context));
  }

  getWord(input, stress, context) {
    const special = this.specialCase(input, stress, context);
    if (special != null) return special;
    let word = input;
    const lower = word.toLowerCase();
    if (word.length > 1 && isAlpha(word.replace(/'/g, "")) && word !== lower
      && !this.inGold(word) && !this.inSilver(word)
      && (isUpper(word) || word.slice(1) === word.slice(1).toLowerCase())
      && (this.inGold(lower) || this.inSilver(lower)
        || this.stemS(lower, stress, context) || this.stemEd(lower, stress, context) || this.stemIng(lower, stress, context))) {
      word = lower;
    }
    if (this.isKnown(word)) return this.lookup(word, stress, context);
    if (word.endsWith("s'") && this.isKnown(`${word.slice(0, -2)}'s`)) return this.lookup(`${word.slice(0, -2)}'s`, stress, context);
    if (word.endsWith("'") && this.isKnown(word.slice(0, -1))) return this.lookup(word.slice(0, -1), stress, context);
    return this.stemS(word, stress, context)
      ?? this.stemEd(word, stress, context)
      ?? this.stemIng(word, stress ?? 0.5, context);
  }

  // One spelled word (letters, apostrophes); null when misaki cannot say it.
  word(text, context = START_CONTEXT) {
    const word = text.replace(/[‘’]/g, "'");
    if (!LEXICON_WORD.test(word)) return null;
    const stress = isLower(word) ? null : isUpper(word) ? 2 : 0.5;
    return this.getWord(word, stress, context) ?? null;
  }

  // A hyphenated word, as misaki handles spaCy's sub-tokens: the longest
  // known span from the right, then balance the stresses of the parts. null
  // when a part is unknown (the whole word then goes to the fallback).
  compound(text, context = START_CONTEXT) {
    const whole = this.word(text, context);
    if (whole != null) return whole;
    const parts = text.split(/(-+)/).filter(Boolean);
    const phonemes = new Array(parts.length).fill(null);
    let left = 0;
    let right = parts.length;
    let ctx = context;
    while (left < right) {
      const span = parts.slice(left, right).join("");
      const ps = /^-+$/.test(span) ? null : this.word(span, ctx);
      if (ps != null) {
        phonemes[left] = ps;
        for (let index = left + 1; index < right; index += 1) phonemes[index] = "";
        ctx = nextContext(ctx, ps, span);
        right = left;
        left = 0;
      } else if (left + 1 < right) {
        left += 1;
      } else {
        right -= 1;
        if (![...parts[right]].every((symbol) => SUBTOKEN_JUNKS.has(symbol))) return null;
        phonemes[right] = "";
        left = 0;
      }
    }
    const spoken = phonemes.map((ps, index) => ({ ps, index })).filter(({ ps }) => ps);
    if (spoken.length >= 2) {
      const marks = spoken.map(({ ps, index }) => [ps.includes(PRIMARY) ? 1 : 0, stressWeight(ps), index]);
      const primaries = marks.reduce((sum, [primary]) => sum + primary, 0);
      if (spoken.length === 2 && parts[spoken[0].index].length === 1) {
        const index = spoken[1].index;
        phonemes[index] = applyStress(phonemes[index], -0.5);
      } else if (primaries > Math.floor((spoken.length + 1) / 2)) {
        marks.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
        for (const [, , index] of marks.slice(0, Math.floor(marks.length / 2))) phonemes[index] = applyStress(phonemes[index], -0.5);
      }
    }
    return phonemes.join("");
  }
}

// misaki writes the flap and glottal stop as T and t for these models.
export function finishPhonemes(ps) {
  return ps.replace(/ɾ/g, "T").replace(/ʔ/g, "t");
}
