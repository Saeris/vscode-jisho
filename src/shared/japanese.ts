/**
 * Script tests, shared by the host and the webview.
 *
 * These were six copies of two regexes that looked like one inconsistency. They are not: the callers
 * ask three genuinely different questions, and the answers correctly differ on the iteration marks
 * (々 〆) and the CJK compatibility block. Naming them separately is the point of this module —
 * previously the distinction existed only as a subtly different character class in each file.
 */

/** CJK ideographs, the rare ones beyond U+FFFF included (𠮟, 𩸽), plus the compatibility block. Neither iteration marks nor kana. */
const KANJI_CLASS = /[㐀-鿿豈-﫿\u{20000}-\u{323AF}]/u;

/**
 * Does this text contain at least one kanji?
 *
 * The tokenizer gate. IPADIC's lattice relies on kanji↔kana script transitions to find word
 * boundaries, so all-kana input (にほんごをはなしますか) has no boundary signal and segments into
 * garbage — features check this and fall back rather than acting on bad segmentation.
 *
 * Iteration marks are deliberately excluded: 々 cannot supply the script transition on its own.
 */
export const hasKanji = (text: string): boolean => KANJI_CLASS.test(text);

/**
 * Is this single character a kanji that could have its own dictionary entry?
 *
 * Used where a character becomes a LOOKUP — the distinct characters of a query in `searchKanji`, and
 * the per-character buttons in a word's headword. Iteration marks are excluded on purpose: 々 has no
 * `kanji_characters` row, so treating it as tappable would give a "kanji not found" dead end, the
 * same failure BACKLOG's kanji-parts fix removed for stroke shapes.
 */
export const isKanjiChar = (character: string): boolean =>
  KANJI_CLASS.test(character);

/**
 * Is this character kanji FOR THE PURPOSE OF READING ALIGNMENT?
 *
 * Includes the iteration marks 々 and 〆 and the zero 〇 (二〇二四), which is the one place they belong: 々 repeats the
 * preceding kanji and therefore carries a reading (人々 → ひとびと), so furigana alignment has to
 * treat it as part of a kanji run or the reading splits in the wrong place. Excluding it here would
 * annotate 人 and leave 々 bare.
 */
export const isKanjiForReading = (character: string): boolean =>
  /[々〆〇]/u.test(character) || isKanjiChar(character);

/** Runs of kana, CJK ideographs (+ rare and compat), the prolonged-sound mark, iteration marks and 〇. */
const JA_RUN = /[぀-ゟ゠-ヿ㐀-鿿豈-﫿\u{20000}-\u{323AF}々〆〇ヶ]+/gu;

export interface JaRun {
  text: string;
  /** Offset of the run's first character within the text. */
  start: number;
}

/** Every Japanese run in a text, in order. The editor, the host and the preview's script all cut text with this, because the preview finds a word's hover by its run. */
export const japaneseRuns = (text: string): JaRun[] =>
  [...text.matchAll(JA_RUN)].map((m) => ({ text: m[0], start: m.index }));

/** Whether a text has any Japanese in it. */
export const hasJapanese = (text: string): boolean =>
  text.search(JA_RUN) !== -1;

/**
 * A search query in the spelling the dictionary uses. JMdict writes Latin letters and digits inside
 * Japanese words full-width (Ｔシャツ) and katakana never half-width, while people type Tシャツ and
 * paste ﾃﾚﾋﾞ. NFKC also joins the separate voicing marks that macOS file names carry.
 */
export const normalizeQuery = (raw: string): string => {
  const query = raw.normalize("NFKC").trim();
  return hasJapanese(query)
    ? query.replaceAll(/[A-Za-z0-9]/g, (c) =>
        String.fromCodePoint(c.codePointAt(0)! + 0xfee0)
      )
    : query;
};
