// The precision scorer for the hand-judged gold corpus (spec 12 §3).
//
// It points the REAL hover at each gold word and reads the entry off the card, so the number it reports is the accuracy a user sees. It used to call the tokenizer and `resolveByLemma` itself, and reported 1.000 while the hover gave 園 for その and 運 for うん: the two mistakes were in the steps between.
//
// A gold word PASSES when the card's headword equals the hand-judged `expect` (kanji writing or the usually-kana form). Optional (genuinely-ambiguous) words are scored separately and never fail.

import * as vscode from "vscode";
import type { Dictionary } from "../../db";
import { provideHover, type HoverDeps } from "../../hoverProvider";
import { segment } from "../../tokenizer";
import type { GoldCase, GoldWord, Register } from "./gold";

export interface WordOutcome {
  sentence: string;
  register: Register;
  word: GoldWord;
  /** The headword on the card, or null when there was no card. */
  resolved: string | null;
  status: "pass" | "fail" | "optional-pass" | "optional-fail";
}

export interface Score {
  outcomes: WordOutcome[];
  /** Decidable (non-optional) words: the precision the gate tracks. */
  decidable: number;
  passed: number;
  /** decidable ? passed / decidable : 1 — precision over words with a definite right answer. */
  precision: number;
  /** Regression cases (spec 12 §3) that failed — any of these failing hard-fails the gate. */
  regressionFailures: string[];
}

const LINK = /command:vscode-jisho\.lookupText\?(?<args>[^)]*)/;

/** The headword of the entry the hover shows at a word, or null when it shows none. */
const hoveredEntry = async (
  dict: Dictionary,
  sentence: string,
  surface: string
): Promise<string | null> => {
  const at = sentence.indexOf(surface);
  if (at === -1) throw new Error(`${surface} is not in ${sentence}`);
  const deps: HoverDeps = {
    hoverEnabled: () => true,
    grammarEnabled: () => true,
    segment,
    search: async (lookup, limit) => dict.search(lookup, limit),
    resolveByLemma: async (lemma, pos, reading) =>
      dict.resolveByLemma(lemma, pos, reading),
    getWord: async (id) => dict.getWord(id)
  };
  const hover = await provideHover(
    { lineAt: () => ({ text: sentence }) },
    new vscode.Position(0, at),
    new vscode.CancellationTokenSource().token,
    deps
  );
  const body = hover?.contents[0];
  if (!(body instanceof vscode.MarkdownString)) return null;
  const args = LINK.exec(body.value)?.groups?.args;
  return args === undefined
    ? null
    : String(JSON.parse(decodeURIComponent(args)));
};

/** Resolve one gold word through the real hover and classify the outcome. */
const scoreWord = async (
  dict: Dictionary,
  gold: GoldCase,
  word: GoldWord
): Promise<WordOutcome> => {
  const resolved = await hoveredEntry(dict, gold.sentence, word.surface);
  const outcome = resolved === word.expect ? "pass" : "fail";
  return {
    sentence: gold.sentence,
    register: gold.register,
    word,
    resolved,
    status: word.optional ? `optional-${outcome}` : outcome
  };
};

export const scoreCorpus = async (
  dict: Dictionary,
  corpus: GoldCase[]
): Promise<Score> => {
  const outcomes: WordOutcome[] = await Promise.all(
    corpus.flatMap((gold) =>
      gold.words.map(async (word) => scoreWord(dict, gold, word))
    )
  );
  const decidableOutcomes = outcomes.filter(
    (o) => o.status === "pass" || o.status === "fail"
  );
  const passed = decidableOutcomes.filter((o) => o.status === "pass").length;
  const decidable = decidableOutcomes.length;
  const regressionFailures = corpus
    .filter(
      (c) =>
        c.regression !== undefined &&
        outcomes.some((o) => o.sentence === c.sentence && o.status === "fail")
    )
    .map((c) => `${c.regression!} — ${c.sentence}`);
  return {
    outcomes,
    decidable,
    passed,
    precision: decidable === 0 ? 1 : passed / decidable,
    regressionFailures
  };
};

/** Per-register precision, for the report line that makes a casual-text regression visible. */
export const precisionByRegister = (
  outcomes: WordOutcome[]
): Record<Register, { passed: number; decidable: number }> => {
  const acc: Record<Register, { passed: number; decidable: number }> = {
    casual: { passed: 0, decidable: 0 },
    formal: { passed: 0, decidable: 0 },
    literary: { passed: 0, decidable: 0 }
  };
  for (const o of outcomes) {
    if (o.status === "pass") {
      acc[o.register].passed++;
      acc[o.register].decidable++;
    } else if (o.status === "fail") {
      acc[o.register].decidable++;
    }
  }
  return acc;
};
