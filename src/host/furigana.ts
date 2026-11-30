/**
 * Furigana annotation as an editor transform: wrap kanji-bearing words in mirrordown ruby syntax
 * ({食|た}べる) using the tokenizer's readings, and strip it back off. The counterpart to
 * spacing.ts — same whole-line, ruby-aware, right-to-left splicing shape. BACKLOG #33.
 */
import { groupSegments, japaneseRuns, stripRuby } from "./hover";
import { stripRubyText, toRubyMarkdown } from "../shared/ruby";
import { segment } from "./tokenizer";
import { hasKanji } from "../shared/japanese";

/**
 * Annotate every kanji-bearing word group in a line. Words that already carry ruby markup are
 * left alone (the stripped span differs from the original), pure-kana runs are skipped (the
 * tokenizer needs script transitions), and each group's reading comes from its own morphemes so
 * conjugations annotate as one word.
 */
export const addFuriganaToLine = async (line: string): Promise<string> => {
  // "keep": this REWRITES the line, so every edit span must still exist in the source. Dropping a
  // marker lets a group's span contain it, and the guard below then refuses the whole word.
  const stripped = stripRuby(line, "keep");
  // Collect replacements first, apply right-to-left so earlier indexes stay valid.
  const edits: Array<{ start: number; end: number; text: string }> = [];
  const runs = japaneseRuns(stripped.text).filter((run) => hasKanji(run.text));
  const grouped = await Promise.all(
    runs.map(async (run) => groupSegments(await segment(run.text)))
  );
  for (const [i, run] of runs.entries()) {
    let offset = run.start;
    for (const group of grouped[i]) {
      const start = offset;
      const end = offset + group.surface.length;
      offset = end;
      if (!hasKanji(group.surface)) continue;

      const origStart = stripped.starts[start];
      const origEnd = stripped.ends[end - 1];
      // Already annotated: the original span is wider than the plain text it maps to, which only
      // happens when ruby markup sits inside it. Re-wrapping would nest braces.
      if (origEnd - origStart !== group.surface.length) continue;

      const reading = group.parts.map((part) => part.reading ?? "").join("");
      if (reading === "") continue;
      const annotated = toRubyMarkdown(group.surface, reading);
      if (annotated !== group.surface) {
        edits.push({ start: origStart, end: origEnd, text: annotated });
      }
    }
  }
  let result = line;
  for (const edit of edits.toReversed()) {
    result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
  }
  return result;
};

/**
 * Remove every ruby group, leaving the base text — and NOTHING else touched.
 *
 * Uses `stripRubyText` rather than `stripRuby(line).text`, and the distinction is a data-loss bug
 * rather than a preference. `stripRuby` exists for ANALYSIS: it also drops markdown emphasis markers,
 * so `彼に*遅れない*ように` reads as one Japanese run for highlighting and hover. This command
 * REWRITES the user's document, where that same behaviour silently ate their markdown —
 * `これは**重要**です` came back as `これは重要です`. The round-trip test above says "neither
 * direction may lose text" and could not catch it, because its input had no emphasis to lose.
 *
 * Cheaper too, incidentally: no index maps and no emphasis set, both of which this discarded.
 */
export const removeFuriganaFromLine = (line: string): string =>
  stripRubyText(line);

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

export const addFurigana = async (text: string): Promise<string> =>
  perLine(text, addFuriganaToLine);

export const removeFurigana = async (text: string): Promise<string> =>
  perLine(text, removeFuriganaFromLine);
