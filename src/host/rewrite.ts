/**
 * What the commands that rewrite a document share: which text is Japanese PROSE, and applying a transform line by line.
 *
 * Furigana and spacing are for reading. In a link target, a URL, code or front matter the same characters are an address or a value, and `[猫](猫.md)` became `[猫]({猫|ねこ}.md)`: a broken link.
 */
import { hasKanji, japaneseRuns, type JaRun } from "../shared/japanese";
import type { RubyStripped } from "./hover";

/** Inline code, the target of a link or an image, a link definition, an HTML tag, and a bare URL. */
const NOT_PROSE =
  /(?<code>`+)[^`].*?\k<code>|(?<=\])\([^)]*\)|^\s*\[[^\]]+\]:\s.*$|<[a-z/!][^>]*>|\b[a-z][a-z0-9+.-]*:\/\/[^\s<>「」。、]+/giu;

/** The runs of a line that can be annotated: Japanese prose with kanji in it, because the tokenizer cannot find the words of an all-kana run. */
export const proseRuns = (line: string, stripped: RubyStripped): JaRun[] => {
  const skipped = [...line.matchAll(NOT_PROSE)].map((m) => ({
    start: m.index,
    end: m.index + m[0].length
  }));
  return japaneseRuns(stripped.text).filter((run) => {
    if (!hasKanji(run.text)) return false;
    const start = stripped.starts[run.start];
    const end = stripped.ends[run.start + run.text.length - 1];
    return !skipped.some((s) => start < s.end && end > s.start);
  });
};

/** The lines inside front matter and code fences, the fences included. */
const blockLines = (lines: readonly string[]): Set<number> => {
  const inside = new Set<number>();
  let from = 0;
  // Front matter is `---`, then keys. A lone `---` is a horizontal rule.
  if (lines[0] === "---" && /^[\w-]+:/u.test(lines[1] ?? "")) {
    const end = lines.findIndex((l, i) => i > 0 && /^(?:---|\.\.\.)$/u.test(l));
    if (end > 0) {
      for (let i = 0; i <= end; i++) inside.add(i);
      from = end + 1;
    }
  }
  let fence: string | undefined;
  for (let i = from; i < lines.length; i++) {
    const marker = /^\s*(?:>\s*)*(?<marker>`{3,}|~{3,})(?<info>.*)$/u.exec(
      lines[i]
    )?.groups;
    if (fence === undefined) {
      // A backtick in the info string means inline code that starts the line.
      if (marker === undefined || marker.info.includes("`")) continue;
      fence = marker.marker;
      inside.add(i);
      continue;
    }
    inside.add(i);
    // Closed by at least as many of the same mark, alone on the line.
    if (
      marker?.marker.startsWith(fence) === true &&
      marker.info.trim() === ""
    ) {
      fence = undefined;
    }
  }
  return inside;
};

/** Transform each line, preserving the text's own line endings. `annotate` transforms leave code and front matter alone; the ones that remove an annotation do not, so they can undo one anywhere. */
export const perLine = async (
  text: string,
  transform: (line: string) => Promise<string> | string,
  { proseOnly }: { proseOnly: boolean }
): Promise<string> => {
  // Odd entries are the line endings, because the pattern captures them.
  const parts = text.split(/(?<eol>\r?\n)/u);
  const skip = proseOnly
    ? blockLines(parts.filter((_, i) => i % 2 === 0))
    : new Set<number>();
  const out = await Promise.all(
    parts.map(async (part, i) =>
      i % 2 === 1 || skip.has(i / 2) ? part : transform(part)
    )
  );
  return out.join("");
};
