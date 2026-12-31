/**
 * 分かち書き (wakachigaki): learner word-spacing as a deterministic transform — the user's manual
 * practice (spacing out sentences for study and for pasting into slides), automated. Spaces go
 * BETWEEN word groups (a conjugated verb stays whole; particles separate), ruby markup survives
 * ({食|た}べる is atomic inside its word), and removal is the inverse. BACKLOG #38.
 */
import { groupSegments, stripRuby } from "./hover";
import { segment } from "./tokenizer";
import { hasKanji, japaneseRuns } from "../shared/japanese";

/** Whether text beside a space is Japanese, or the brace of a ruby group. */
const isJaOrRubyEdge = (text: string): boolean =>
  /[{}]/u.test(text) || japaneseRuns(text).length > 0;

/**
 * Insert a space at each word-group boundary inside a line's Japanese runs. Pure-kana runs are
 * left untouched (the tokenizer needs kanji↔kana transitions; wrong boundaries would be worse
 * than none). Indexes compute in ruby-stripped space and map back, so an insertion before a
 * ruby-marked word lands before its `{`.
 */
export const addSpacingToLine = async (line: string): Promise<string> => {
  // "keep": rewriting, same as furigana.ts — with markers dropped the offsets are computed against
  // text the source does not have, and spaces land inside the markup (`私 は** 本** を 読む`).
  const stripped = stripRuby(line, "keep");
  // Collect original-index insertion points first; apply right-to-left so indexes stay valid.
  const runs = japaneseRuns(stripped.text).filter((run) => hasKanji(run.text));
  const grouped = await Promise.all(
    runs.map(async (run) => groupSegments(await segment(run.text)))
  );
  const insertions: number[] = [];
  for (const [i, run] of runs.entries()) {
    let offset = run.start;
    for (const group of grouped[i].slice(0, -1)) {
      offset += group.surface.length;
      insertions.push(stripped.starts[offset]);
    }
  }
  let result = line;
  for (const at of insertions.toReversed()) {
    result = `${result.slice(0, at)} ${result.slice(at)}`;
  }
  return result;
};

/**
 * Remove learner spacing: delete space runs whose nearest non-space neighbours on BOTH sides are
 * Japanese (or ruby-group braces). Spaces at English↔Japanese boundaries stay — they are real.
 */
export const removeSpacingFromLine = (line: string): string => {
  let result = "";
  let i = 0;
  while (i < line.length) {
    const char = line[i];
    if (char === " " || char === "　") {
      let end = i;
      while (end < line.length && (line[end] === " " || line[end] === "　")) {
        end++;
      }
      // Two code units, because a rare kanji takes both.
      const prev = Array.from(result.slice(-2)).at(-1) ?? "";
      const next = Array.from(line.slice(end, end + 2)).at(0) ?? "";
      if (isJaOrRubyEdge(prev) && isJaOrRubyEdge(next)) {
        i = end; // drop the whole space run
        continue;
      }
    }
    result += char;
    i++;
  }
  return result;
};

/** Split-transform-join over lines, preserving the text's own line endings. */
const perLine = async (
  text: string,
  transform: (line: string) => Promise<string> | string
): Promise<string> => {
  const parts = text.split(/(?<eol>\r?\n)/);
  const out = await Promise.all(
    parts.map(async (part) => (/^\r?\n$/.test(part) ? part : transform(part)))
  );
  return out.join("");
};

export const addSpacing = async (text: string): Promise<string> =>
  perLine(text, addSpacingToLine);

export const removeSpacing = async (text: string): Promise<string> =>
  perLine(text, removeSpacingFromLine);
