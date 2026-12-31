/**
 * Pure logic for the editor hover provider: find the Japanese text run under the cursor, then
 * pick which tokenized word within it the cursor is on. Kept free of vscode/tokenizer imports so
 * it unit-tests as plain string math.
 */
import { AUX_GLOSS } from "../shared/grammar";
import { glossTag } from "../shared/hoverHtml";
import { hasKanji, japaneseRuns, type JaRun } from "../shared/japanese";
import type { PartOfSpeech } from "../shared/messages";

/**
 * The contiguous Japanese run containing `character` in `line`, or null. A cursor sitting just
 * past the last character of a run (hover at word end) still counts.
 */
export const japaneseRunAt = (line: string, character: number): JaRun | null =>
  japaneseRuns(line).find(
    ({ text, start }) => character >= start && character <= start + text.length
  ) ?? null;

/**
 * A line with mirrordown ruby markup ({食|た}べます) reduced to its base text AND inline markdown
 * emphasis markers (`*`, `**`, `_`, `` ` ``, `==`, `~~`) removed, plus per-character maps back to the
 * original line. Both matter because a Japanese run must survive the markdown wrapped around it:
 * `彼に*遅れない*ように` is one run, not three.
 *
 * Hover logic runs on `text`; `starts`/`ends` give each stripped character's original span — widened
 * at ruby-group edges so a highlight covering a group covers the whole `{…|…}` construct, and so a
 * cursor on the reading or braces maps into the base. Stripped markers fold into a neighbour's span,
 * so no original index is lost.
 */
export interface RubyStripped {
  text: string;
  /** starts[i]: original index where stripped char i's unit begins. */
  starts: number[];
  /** ends[i]: original index just past stripped char i's unit. */
  ends: number[];
}

/**
 * A ruby group: `{base|reading}`. The base and reading each allow an escaped pipe (`\|`, mirrordown's
 * way of putting a literal pipe inside either side), so a `\|` no longer prematurely ends the base.
 * `(?:\\.|[^…])` = an escaped anything, or a normal char.
 */
const RUBY = /\{(?<base>(?:\\.|[^|{}\n])+)\|(?:\\.|[^{}\n])*\}/g;

/** Undo mirrordown's `\x` escapes (`\|` → `|`, `\\` → `\`) in an extracted base/reading. */
const unescape = (s: string): string =>
  s.replaceAll(/\\(?<char>.)/g, "$<char>");

/**
 * Inline markdown emphasis/marker runs that wrap Japanese but are not part of it. Order matters: the
 * longer `**`/`__` before the single `*`/`_`. Backtick (code) and `==` (highlight) too. NOT a markdown
 * parser — just the inline markers that fragment a Japanese run.
 */
const EMPHASIS = /\*\*|__|~~|==|\*|_|`/g;

/**
 * What to do with those markers — a REQUIRED choice, because the two answers serve opposite purposes
 * and picking the wrong one has now caused three bugs.
 *
 * `"drop"` is for ANALYSIS: it makes `彼に*遅れない*ように` read as ONE Japanese run instead of three,
 * which is what run detection, tokenization and the hover want (the "gaps in coverage" the user
 * originally reported).
 *
 * `"keep"` is for REWRITING. A command that edits the user's document must map its edits onto spans
 * that still exist in the source; dropping a marker means a group's source span can CONTAIN that
 * marker, and any edit over that span deletes it. `addFurigana` avoided the deletion by refusing to
 * annotate at all (BACKLOG #52 — `*重要*です` silently got no furigana), `addSpacing` did not and
 * emitted `私 は** 本** を 読む`, and `removeFurigana` deleted emphasis outright.
 *
 * No default. A default that is right for four callers and destructive for two is the shape of the
 * original mistake.
 */
export type EmphasisHandling = "drop" | "keep";

export const stripRuby = (
  line: string,
  emphasis: EmphasisHandling
): RubyStripped => {
  const starts: number[] = [];
  const ends: number[] = [];
  let text = "";

  // Emit one plain source char at `i` mapped 1:1.
  const emitPlain = (i: number): void => {
    text += line[i];
    starts.push(i);
    ends.push(i + 1);
  };

  // Positions covered by an emphasis marker — dropped from output, but their span is folded into a
  // neighbouring char's map so no original index is lost.
  const dropped = new Set<number>();
  if (emphasis === "drop") {
    for (const m of line.matchAll(EMPHASIS)) {
      for (let i = m.index; i < m.index + m[0].length; i++) dropped.add(i);
    }
  }

  let cursor = 0;
  for (const match of line.matchAll(RUBY)) {
    // Plain (and emphasis) text before this ruby group.
    for (let i = cursor; i < match.index; i++) {
      if (!dropped.has(i)) emitPlain(i);
    }
    const base = unescape(match.groups?.base ?? "");
    const groupEnd = match.index + match[0].length;
    // The whole group maps to the base characters; the first/last widen to cover the braces and
    // reading so a highlight or cursor anywhere in `{…|…}` resolves to the base.
    for (let k = 0; k < base.length; k++) {
      text += base[k];
      starts.push(k === 0 ? match.index : match.index + 1 + k);
      ends.push(k === base.length - 1 ? groupEnd : match.index + 2 + k);
    }
    cursor = groupEnd;
  }
  for (let i = cursor; i < line.length; i++) {
    if (!dropped.has(i)) emitPlain(i);
  }
  return { text, starts, ends };
};

/** The stripped index whose original span contains `origChar` (clamped to the nearest unit). */
export const toStrippedIndex = (
  stripped: RubyStripped,
  origChar: number
): number => {
  for (let i = 0; i < stripped.text.length; i++) {
    if (origChar < stripped.ends[i]) return i;
  }
  return stripped.text.length;
};

export interface RunSegment {
  surface: string;
  lemma: string;
}

/** A morpheme as the grouping logic sees it: optional reading, so plain fixtures stay simple. */
export interface Morpheme extends RunSegment {
  pos: PartOfSpeech;
  reading?: string;
}

export interface PosSegment extends RunSegment {
  pos: PartOfSpeech;
  reading?: string;
  /** Raw morphemes already folded into this segment (the tokenizer merges verb+auxiliaries). */
  parts?: Morpheme[];
}

const partsOf = (s: PosSegment): Morpheme[] =>
  s.parts ?? [
    { surface: s.surface, lemma: s.lemma, pos: s.pos, reading: s.reading }
  ];

/**
 * Merge each auxiliary (and a verb's て/で) onto the group before it, so a conjugated form is one
 * unit: 食べ|たく|なかっ|た → 食べたくなかった with head lemma 食べる. Hovering any part of the
 * conjugation then describes the word, not the fragment — the "suffixes detached from verbs"
 * problem. Particles otherwise stay their own group (を belongs to no word).
 */
export interface SegmentGroup {
  surface: string;
  lemma: string;
  /** The head morpheme plus every auxiliary attached to it, in order. */
  parts: Morpheme[];
}

export const groupSegments = (segments: PosSegment[]): SegmentGroup[] => {
  const groups: Array<SegmentGroup & { headPos: string }> = [];
  for (const s of segments) {
    const last = groups.at(-1);
    const attaches =
      last !== undefined &&
      (s.pos === "auxiliary" ||
        (s.pos === "particle" &&
          (s.surface === "て" || s.surface === "で") &&
          last.headPos === "verb"));
    if (attaches) {
      last.surface += s.surface;
      last.parts.push(...partsOf(s));
    } else {
      groups.push({
        surface: s.surface,
        lemma: s.lemma,
        headPos: s.pos,
        parts: [...partsOf(s)]
      });
    }
  }
  return groups.map(({ surface, lemma, parts }) => ({
    surface,
    lemma,
    parts
  }));
};

/** Particles that follow a noun and never a bare verb stem. に is not one: のみに行く. */
const NOUN_PARTICLES = new Set(["は", "が", "を", "の"]);

/**
 * The groups of a run with no kanji in it.
 *
 * Without kanji the tokenizer has less to go on, and one mistake stands out: it reads a noun as the stem of a verb, 彼は as 枯れ + は. A stem cannot be followed by those particles, so there the word is taken as written.
 */
const groupKana = (segments: PosSegment[]): SegmentGroup[] => {
  const groups = groupSegments(segments);
  return groups.map((group, index) => {
    const [head, ...tail] = group.parts;
    const next = groups.at(index + 1);
    const misread =
      head.pos === "verb" &&
      head.surface !== head.lemma &&
      // 彼ら: a suffix keeps it a noun. An auxiliary or て makes it a verb.
      tail.every((part) => part.pos === "noun") &&
      next !== undefined &&
      NOUN_PARTICLES.has(next.surface);
    if (!misread) return group;
    const { surface } = group;
    return {
      surface,
      lemma: surface,
      parts: [{ surface, lemma: surface, pos: "noun", reading: surface }]
    };
  });
};

/** Split a Japanese run into the words a cursor can be on. The hover and the editor commands share it, so they agree on what a word is. */
export const wordsOfRun = async (
  run: string,
  segment: (text: string) => Promise<PosSegment[]>
): Promise<SegmentGroup[]> => {
  const segments = await segment(run);
  return hasKanji(run) ? groupSegments(segments) : groupKana(segments);
};

/**
 * A compact reading of a conjugated group's structure, e.g.
 * `食べたくなかった = 食べる + 〜たい (want to) + 〜ない (negation) + 〜た (past)`.
 * Null when the group is a bare word — nothing to explain.
 */
export const describeGroup = (group: SegmentGroup): string | null => {
  if (group.parts.length < 2) return null;
  const chain = group.parts
    .slice(1)
    .map((part) => {
      const gloss = AUX_GLOSS[part.lemma];
      return gloss === undefined
        ? `〜${part.lemma}`
        : `〜${part.lemma} (${gloss})`;
    })
    .join(" + ");
  return `${group.surface} = ${group.parts[0].lemma || group.parts[0].surface} + ${chain}`;
};

/**
 * Like `describeGroup`, but each auxiliary is an `<ins title="…">〜lemma</ins>` tag: the short form
 * stays inline and its meaning ("want to", "past") rides in the tooltip rather than crowding the
 * line with parentheticals. For the HTML word hover. The plain `describeGroup` stays for any caller
 * that cannot render HTML.
 */
export const describeGroupHtml = (group: SegmentGroup): string | null => {
  if (group.parts.length < 2) return null;
  const chain = group.parts
    .slice(1)
    .map((part) => {
      const gloss = AUX_GLOSS[part.lemma];
      return gloss === undefined
        ? `〜${part.lemma}`
        : glossTag(`〜${part.lemma}`, gloss);
    })
    .join(" + ");
  return `${group.surface} = ${group.parts[0].lemma || group.parts[0].surface} + ${chain}`;
};

/** A word resolved at a cursor: what was written, what to look up, and where it sits. */
export interface ResolvedWord {
  /** The conjugated form as written — what to highlight, and what to speak. */
  surface: string;
  /** The dictionary form to search (the lemma when known, else the surface). */
  lookup: string;
  /** Stripped-space index where the word starts, for mapping back to the original line. */
  start: number;
  /** The matched group, when tokenization produced one (carries the conjugation chain). */
  group?: SegmentGroup;
}

/**
 * The segment covering `offset` within the run the segments tile, plus the offset where it starts
 * — the hover's lookup candidate and highlight range. Null when offset falls past the segments
 * (defensive; segments should tile the run exactly).
 */
export const wordAt = <S extends RunSegment>(
  segments: S[],
  offset: number
): { segment: S; start: number } | null => {
  let start = 0;
  for (const segment of segments) {
    const end = start + segment.surface.length;
    if (offset < end) return { segment, start };
    start = end;
  }
  return null;
};

/**
 * Resolve the word at a cursor inside a Japanese run, given that run's grouped segmentation.
 *
 * Pure, so the hover and the editor commands share ONE definition of "the word under the cursor" —
 * two implementations would eventually disagree about which word a click means. Callers do the
 * async part (`wordsOfRun`) and hand the groups in. With no groups, the whole run is the word.
 */
export const resolveWord = (
  run: JaRun,
  groups: SegmentGroup[],
  cursor: number
): ResolvedWord => {
  const hit = wordAt(groups, cursor - run.start);
  if (hit === null) {
    return { surface: run.text, lookup: run.text, start: run.start };
  }
  return {
    surface: hit.segment.surface,
    lookup: hit.segment.lemma === "" ? hit.segment.surface : hit.segment.lemma,
    start: run.start + hit.start,
    group: hit.segment
  };
};

/**
 * A group's opening nouns written together, longest first: 一日中, then 一日.
 *
 * The tokenizer cuts a suffix from its word, and the group keeps only the head as its lemma, so 三人 was looked up as 三 and 食べ方 as 食べる. Many such words have entries of their own. Empty when no suffix follows.
 */
export const compoundsOf = (group: SegmentGroup): string[] => {
  const found: string[] = [];
  let written = "";
  for (const [index, part] of group.parts.entries()) {
    if (index > 0 && part.pos !== "noun") break;
    written += part.surface;
    if (index > 0) found.unshift(written);
  }
  return found;
};

/** The noun suffix under the cursor (the さん of 田中さん), or null. */
export const suffixAt = (
  group: SegmentGroup,
  groupStart: number,
  cursor: number
): { part: Morpheme; start: number } | null => {
  let start = groupStart;
  for (const [index, part] of group.parts.entries()) {
    const end = start + part.surface.length;
    if (cursor >= start && cursor < end) {
      return index > 0 && part.pos === "noun" ? { part, start } : null;
    }
    start = end;
  }
  return null;
};

/**
 * The lemma of the auxiliary morpheme under the cursor, or null.
 *
 * A conjugated group is one hover target (食べたくなかった all describes 食べる), but the cursor is
 * still sitting on ONE of its pieces — and which piece it is, is the difference between explaining
 * 〜たい and explaining 〜た. Walks the group's morphemes by surface length to find the one spanning
 * the cursor, which is the same offset arithmetic `wordAt` does one level up.
 *
 * Returns null for the head word (the content morpheme is explained by its dictionary entry, not by
 * a grammar note) and for any morpheme that is not an auxiliary.
 */
export const auxiliaryAt = (
  group: SegmentGroup,
  groupStart: number,
  cursor: number
): string | null => {
  let offset = groupStart;
  for (const [index, part] of group.parts.entries()) {
    const end = offset + part.surface.length;
    if (cursor >= offset && cursor < end) {
      // Index 0 is the content word the group is built around; its meaning is the dictionary entry.
      if (index === 0 || part.pos !== "auxiliary") return null;
      return part.lemma === "" ? part.surface : part.lemma;
    }
    offset = end;
  }
  return null;
};
