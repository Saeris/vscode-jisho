import { describe, expect, it, vi } from "vite-plus/test";
import * as vscode from "vscode";
import { provideHover, type HoverDeps } from "../hoverProvider";
import type { SearchResultDto } from "../../shared/messages";

/**
 * What the hover does with a word it is unsure of. Which entry it finds for real text is measured against the real dictionary in `accuracy.spec.ts`.
 */

vi.mock("vscode", () => {
  class MarkdownString {
    value = "";
    appendMarkdown(text: string): void {
      this.value += text;
    }
  }
  class Position {
    line: number;
    character: number;
    constructor(line: number, character: number) {
      this.line = line;
      this.character = character;
    }
  }
  class Range {}
  class Hover {
    contents: MarkdownString[];
    constructor(contents: MarkdownString) {
      this.contents = [contents];
    }
  }
  class CancellationTokenSource {
    token = { isCancellationRequested: false };
  }
  return { MarkdownString, Position, Range, Hover, CancellationTokenSource };
});

const entry = (headword: string, common: boolean): SearchResultDto => ({
  id: headword,
  headword,
  common,
  reading: "",
  glossPreview: "",
  jlpt: null
});

/** Hover the first character of a text cut into the given words, each a noun that resolves to `found`. */
const hoverFirst = async (
  words: string[],
  found: SearchResultDto
): Promise<vscode.Hover | undefined> => {
  const deps: HoverDeps = {
    hoverEnabled: () => true,
    grammarEnabled: () => true,
    segment: async () =>
      words.map((surface) => ({
        surface,
        lemma: surface,
        reading: "",
        pos: "noun",
        parts: [{ surface, lemma: surface, reading: "", pos: "noun" }]
      })),
    search: async () => [],
    resolveByLemma: async (lemma) => (lemma === words[0] ? found : null),
    // Only the fields the card reads.
    getWord: async () => ({ kana: [], senses: [] }) as never
  };
  return provideHover(
    { lineAt: () => ({ text: words.join("") }) },
    new vscode.Position(0, 0),
    new vscode.CancellationTokenSource().token,
    deps
  );
};

describe("provideHover on a very long line", () => {
  it("reads only the text around the cursor", async () => {
    // WHY: a data dump can be one line of a megabyte. Every hover scanned and tokenized all of it, on the thread that every extension shares.
    const tokenized: string[] = [];
    await provideHover(
      { lineAt: () => ({ text: "猫".repeat(1_000_000) }) },
      new vscode.Position(0, 500_000),
      new vscode.CancellationTokenSource().token,
      {
        hoverEnabled: () => true,
        grammarEnabled: () => true,
        segment: async (text) => {
          tokenized.push(text);
          return [];
        },
        search: async () => [],
        resolveByLemma: async () => null,
        getWord: async () => null
      }
    );
    expect(tokenized.join("").length).toBeLessThan(5000);
  });
});

describe("provideHover in a run with no kanji", () => {
  it("says nothing for a single kana cut out of it", async () => {
    // WHY: えいが is cut into え and いが, and every kana is some word: 絵 ("picture") is worse than no answer.
    const e = entry("絵", true);
    await expect(hoverFirst(["え", "いが"], e)).resolves.toBeUndefined();
    await expect(hoverFirst(["え"], e)).resolves.toBeDefined();
  });

  it("says nothing when only a rare kanji word matches", async () => {
    // WHY: ぼく found 墨 ("ink"). Nobody writes a rare word in kana and leaves the reader to guess.
    await expect(
      hoverFirst(["ぼく"], entry("墨", false))
    ).resolves.toBeUndefined();
    // Rare but kana, like つべこべ: that is how it is written.
    await expect(
      hoverFirst(["つべこべ"], entry("つべこべ", false))
    ).resolves.toBeDefined();
    // Rare but written in kanji: the reader sees the word itself.
    await expect(
      hoverFirst(["把持"], entry("把持", false))
    ).resolves.toBeDefined();
  });
});
