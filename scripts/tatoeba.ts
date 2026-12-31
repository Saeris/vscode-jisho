/**
 * Which dictionary entries a Tatoeba sentence is an example of. Apart from the build, which runs when it is imported, so that it can be tested.
 */

/**
 * One head-word token in a B-line: `headword(reading)[NN]{surface}~`, all but the headword optional.
 *
 * - `headword`: the dictionary form.
 * - `(reading)`: the reading that tells homographs apart, or `(#1234567)`, the id of the entry itself.
 * - `[NN]`: the 1-based, zero-padded sense number, on about a fifth of the tokens.
 * - `{surface}`: the form as written in the sentence. Not used: the whole sentence is stored.
 * - `~`: a "checked" mark. Not used.
 */
const BLINE_TOKEN =
  /^(?<headword>[^([{~]+)(?:\((?:#(?<id>\d+)|(?<reading>[^)]*))\))?(?:\[(?<sense>\d+)\])?(?:\{[^}]*\})?~?/u;

export interface BLineToken {
  headword: string;
  /** The JMdict entry, where the index names it. */
  id?: string;
  reading?: string;
  /** 1-based. */
  sense?: number;
}

export const parseBLine = (bline: string): BLineToken[] =>
  bline.split(/\s+/u).flatMap((raw) => {
    const g = BLINE_TOKEN.exec(raw)?.groups;
    if (!g?.headword) return [];
    return [
      {
        headword: g.headword,
        id: g.id || undefined,
        reading: g.reading || undefined,
        sense: g.sense ? Number(g.sense) : undefined
      }
    ];
  });

/** The entries of the dictionary, by what a token can name them with. */
export interface EntryIndex<T> {
  byId: ReadonlyMap<string, T>;
  /** Keyed `${kanji}\t${reading}`. */
  byKanjiReading: ReadonlyMap<string, T[]>;
  byKanji: ReadonlyMap<string, T[]>;
  byReading: ReadonlyMap<string, T[]>;
}

/**
 * The entries a token means.
 *
 * An id is the entry itself, and an entry this build does not have is no other entry. A headword in kana means a word that is written in kana: read as a sound alone, the は of nearly every sentence was an example of 葉, 歯 and 刃.
 */
export const entriesOf = <T extends { writtenInKana: boolean }>(
  token: BLineToken,
  index: EntryIndex<T>
): T[] => {
  if (token.id !== undefined) {
    const entry = index.byId.get(token.id);
    return entry === undefined ? [] : [entry];
  }
  const exact =
    token.reading === undefined
      ? undefined
      : index.byKanjiReading.get(`${token.headword}\t${token.reading}`);
  return (
    exact ??
    index.byKanji.get(token.headword) ??
    (index.byReading.get(token.headword) ?? []).filter((e) => e.writtenInKana)
  );
};
