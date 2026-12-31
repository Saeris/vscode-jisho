/**
 * The editor hover: orchestrates run detection, tokenizing, grammar-note routing, and dictionary
 * lookup into a `vscode.Hover`. Extracted from `extension.ts` to keep the entry point to
 * registration — the string/markup logic lives in `./hover`, `../shared/grammar`, and
 * `../shared/hoverHtml`; this file is the vscode-facing seam that glues them to the DB.
 *
 * Routing rule (the "one hover, one subject" fix): the cursor sits on exactly one thing, and the
 * hover explains THAT.
 *   - on a particle          → its grammar note (JMdict's gloss is what the reader is stuck on)
 *   - on an auxiliary         → its grammar note (the 〜たい under the cursor, not the base word)
 *   - on a content word       → its dictionary definition
 * A definition and a grammar note never render together — hovering 置きたい's たい shows the 〜たい
 * note alone; hovering 置き shows the 置く definition alone.
 */
import * as vscode from "vscode";
import {
  auxiliaryAt,
  compoundsOf,
  describeGroupHtml,
  japaneseRunAt,
  resolveWord,
  stripRuby,
  suffixAt,
  toStrippedIndex,
  wordsOfRun,
  type SegmentGroup
} from "./hover";
import {
  AUXILIARY_NOTES,
  PARTICLE_NOTES,
  noteToMarkdown,
  type GrammarNote
} from "../shared/grammar";
import { wordHoverMarkdown } from "../shared/hoverHtml";
import type { DetailedSegment } from "./tokenizer";
import type {
  PartOfSpeech,
  SearchResultDto,
  WordDetailDto
} from "../shared/messages";
import { hasKanji } from "../shared/japanese";

/** The entry a word resolved to. */
type HoverMatch = Pick<SearchResultDto, "id" | "headword" | "common">;

/**
 * Everything the hover needs from the outside world, injected so this module stays free of the
 * provider class and the vscode config singleton — and unit-testable with fakes.
 */
export interface HoverDeps {
  /** Whether the hover is enabled at all (the `hover.enabled` setting). */
  hoverEnabled: () => boolean;
  /** Whether grammar notes are shown (the `grammar.enabled` setting). */
  grammarEnabled: () => boolean;
  /** Tokenize a Japanese run into folded segments. */
  segment: (text: string) => Promise<DetailedSegment[]>;
  /** Search for the best dictionary match id for a lookup form. */
  search: (lookup: string, limit: number) => Promise<HoverMatch[]>;
  /**
   * Resolve a tokenizer (lemma, POS) directly to the best entry — POS-aware, so a verb lemma resolves
   * to the verb entry rather than a same-reading noun (する→為る, not 擦る/死). Null when the lemma
   * matches nothing, in which case the caller falls back to `search`.
   */
  resolveByLemma: (
    lemma: string,
    pos: PartOfSpeech,
    reading?: string
  ) => Promise<HoverMatch | null>;
  /** Full entry for an id. */
  getWord: (id: string) => Promise<WordDetailDto | null>;
}

/** Build a non-trusted, HTML-enabled grammar-note hover body. */
const grammarMarkdown = (markdown: string): vscode.MarkdownString => {
  const md = new vscode.MarkdownString(undefined, true);
  md.supportHtml = true;
  md.appendMarkdown(markdown);
  return md;
};

/** The range of a stretch of one line. */
const lineRange = (
  line: number,
  [start, end]: [number, number]
): vscode.Range => new vscode.Range(line, start, line, end);

/** A grammar-note hover over a given original-line span. */
const noteHover = (
  heading: string,
  note: GrammarNote,
  range: vscode.Range
): vscode.Hover =>
  new vscode.Hover(grammarMarkdown(noteToMarkdown(heading, note)), range);

/** The rich word-definition body: ruby headword, breakdown, glosses, POS pills, example, link. */
const wordDefinitionMarkdown = (
  word: WordDetailDto,
  headword: string,
  group: SegmentGroup | undefined
): vscode.MarkdownString => {
  const reading = word.kana.length > 0 ? word.kana[0].text : "";
  // The HTML breakdown (each auxiliary an <ins title> tag) — only for a genuinely conjugated group.
  const breakdown = group ? describeGroupHtml(group) : null;
  const md = new vscode.MarkdownString(undefined, true);
  md.isTrusted = { enabledCommands: ["vscode-jisho.lookupText"] };
  md.supportHtml = true;
  const body = wordHoverMarkdown({
    headword,
    reading,
    breakdown,
    senses: word.senses
  });
  const tail = [
    body,
    "---",
    `[Open in Jisho](command:vscode-jisho.lookupText?${encodeURIComponent(JSON.stringify(headword))})`
  ];
  md.appendMarkdown(tail.join("\n\n"));
  return md;
};

/** How far from the cursor a hover reads. No sentence is this long. */
const HOVER_REACH = 1000;

/** All the hover reads of a document. The Markdown preview asks about text that is not in one. */
export interface HoverText {
  lineAt: (line: number) => { text: string };
}

export const provideHover = async (
  document: HoverText,
  position: vscode.Position,
  token: vscode.CancellationToken,
  deps: HoverDeps
): Promise<vscode.Hover | undefined> => {
  if (!deps.hoverEnabled()) return undefined;

  // Work on the line with mirrordown ruby markup stripped ({食|た}べました → 食べました): the braces
  // would otherwise split the Japanese run. All indexes below are stripped-space; the maps translate
  // back for the highlight range.
  // Only the text around the cursor: a minified file or a data dump is one line, and a megabyte of it held the extension host for a tenth of a second on every hover.
  const { text } = document.lineAt(position.line);
  const from = Math.max(0, position.character - HOVER_REACH);
  const stripped = stripRuby(
    text.slice(from, position.character + HOVER_REACH),
    "drop"
  );
  const cursor = toStrippedIndex(stripped, position.character - from);
  /** The columns of the line that a stretch of the stripped text came from. */
  const columns = (start: number, length: number): [number, number] => [
    from + stripped.starts[start],
    from + stripped.ends[start + length - 1]
  ];
  const run = japaneseRunAt(stripped.text, cursor);
  if (run === null) return undefined;

  /** The definition of an entry, over the part of the run it explains. */
  const definitionHover = async (
    match: HoverMatch,
    start: number,
    length: number,
    group?: SegmentGroup
  ): Promise<vscode.Hover | undefined> => {
    if (token.isCancellationRequested) return undefined;
    const word = await deps.getWord(match.id);
    if (word === null) return undefined;
    return new vscode.Hover(
      wordDefinitionMarkdown(word, match.headword, group),
      lineRange(position.line, columns(start, length))
    );
  };

  // A particle that is its own run (the は in 「これ」は「本」). Answer it directly: a single character
  // has no segmentation to get wrong.
  if (deps.grammarEnabled() && Array.from(run.text).length === 1) {
    const particle = PARTICLE_NOTES[run.text];
    if (particle) {
      return noteHover(
        run.text,
        particle,
        lineRange(position.line, columns(run.start, 1))
      );
    }
  }

  // Group auxiliaries (and a verb's て/で) onto their verb/adjective, so hovering anywhere in
  // 食べたくなかった resolves 食べる — not the たい fragment under the cursor.
  const groups = await wordsOfRun(run.text, deps.segment);
  const {
    surface,
    lookup,
    start: wordStart,
    group
  } = resolveWord(run, groups, cursor);

  // A particle inside a longer run (the を in 本を読みます) is its own segment. Grammar note, not the
  // JMdict lexicographer gloss.
  if (deps.grammarEnabled() && group?.parts[0]?.pos === "particle") {
    const particle = PARTICLE_NOTES[group.surface];
    if (particle) {
      return noteHover(
        group.surface,
        particle,
        lineRange(position.line, columns(wordStart, group.surface.length))
      );
    }
  }

  // The auxiliary under the cursor (the たい in 置きたい): its grammar note REPLACES the word
  // definition. The cursor is on the aux, so the aux is what the hover explains — not the base word.
  // This is the "one hover, one subject" rule; stacking both buried the word's meaning and was the
  // reported double-match.
  if (deps.grammarEnabled()) {
    const auxLemma = group ? auxiliaryAt(group, wordStart, cursor) : null;
    const auxNote = auxLemma === null ? undefined : AUXILIARY_NOTES[auxLemma];
    if (auxLemma !== null && auxNote !== undefined) {
      return noteHover(
        `〜${auxLemma}`,
        auxNote,
        lineRange(position.line, columns(wordStart, surface.length))
      );
    }
  }

  // Content word → dictionary definition.
  // One kana cut out of an all-kana run is the tokenizer guessing (えいが → え + いが), and nearly any
  // kana is a word: saying nothing is better than 絵.
  if (surface.length === 1 && run.text.length > 1 && !hasKanji(run.text)) {
    return undefined;
  }
  // A phrase with an entry of its own is that entry: しかたがない, not 仕方. One that ends in a
  // particle is left alone, because これは has an entry too, and これ is what the reader points at.
  if (
    groups.length > 1 &&
    !hasKanji(run.text) &&
    groups.at(-1)?.parts[0].pos !== "particle"
  ) {
    const phrase = await deps.resolveByLemma(run.text, "other", run.text);
    if (phrase !== null) {
      return definitionHover(phrase, run.start, run.text.length);
    }
  }
  // A word with a suffix, when it has an entry as written: 三人, 食べ方. Otherwise a cursor on the suffix asks about the suffix: the さん of 田中さん.
  if (group !== undefined) {
    for (const written of compoundsOf(group)) {
      const compound = await deps.resolveByLemma(written, "noun");
      if (compound !== null) {
        return definitionHover(compound, wordStart, written.length);
      }
    }
    const suffix = suffixAt(group, wordStart, cursor);
    if (suffix !== null) {
      const { part, start } = suffix;
      const match = await deps.resolveByLemma(part.lemma, "noun", part.reading);
      if (match !== null) {
        return definitionHover(match, start, part.surface.length);
      }
    }
  }
  // Resolve POS-aware when the tokenizer categorized the word: passing its (lemma, POS) directly
  // resolves する→為る (verb), not 擦る "to rub" (freq-ranked), and し's lemma する→為る, not 死. Fall
  // back to `search` when there's no group POS (a pure-kana run the tokenizer couldn't segment).
  const pos = group?.parts[0]?.pos ?? "other";
  // The tokenizer's reading disambiguates homographs (本 read ほん is 本, not 元/もと).
  const reading = group?.parts[0]?.reading;
  let match: HoverMatch | null;
  if (pos === "other") {
    const results = await deps.search(lookup, 1);
    match = results.length > 0 ? results[0] : null;
  } else {
    match = await deps.resolveByLemma(lookup, pos, reading);
  }
  if (match === null) return undefined;
  // Written in kana, a word that is both rare and normally in kanji is a homophone the tokenizer
  // landed on, not what the writer meant: ぼく is not 墨.
  if (!hasKanji(run.text) && hasKanji(match.headword) && !match.common) {
    return undefined;
  }
  return definitionHover(match, wordStart, surface.length, group);
};
