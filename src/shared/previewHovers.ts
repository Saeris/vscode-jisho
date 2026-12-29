/**
 * What the extension host and the Markdown preview's script agree on.
 *
 * The preview gives a contributed script no way to message its extension, and its CSP blocks every request. So the host looks each word up beforehand and embeds the answers in the rendered page, and the script finds them again by text. That only works if both sides cut the page into the same Japanese runs, which is why the cutting rules live here.
 */

/** The element that carries the embedded hovers, as JSON in `data-hovers`. */
export const HOVER_DATA_ID = "vscode-jisho-hovers";

/** One hoverable stretch of a run: `[start, end, index into cards]`. */
export type PreviewSpan = [start: number, end: number, card: number];

export interface PreviewHovers {
  /** Card bodies as HTML, each stored once however often its word appears. */
  cards: string[];
  /** For each run, what every character of it answers with. Null where there is no hover. */
  runs: Record<string, Array<PreviewSpan | null>>;
}

/** Tags that do not interrupt a word: `彼に<em>遅れない</em>ように` is one run. */
const INLINE_TAGS = new Set(
  "a abbr b bdi bdo big cite code del dfn em font i img ins kbd label mark q rb ruby s samp small span strike strong sub sup time tt u var wbr".split(
    " "
  )
);

/** Tags whose content is not part of the text: a ruby reading would split the word it annotates. */
const SKIPPED_TAGS = new Set(["rt", "rp", "script", "style"]);

export const isInlineTag = (tag: string): boolean =>
  INLINE_TAGS.has(tag.toLowerCase());

export const isSkippedTag = (tag: string): boolean =>
  SKIPPED_TAGS.has(tag.toLowerCase());

/** The same characters the editor hover treats as Japanese. */
const JA_RUN = /[぀-ゟ゠-ヿ㐀-鿿豈-﫿々〆ヶ]+/g;

export const textRuns = (
  text: string
): Array<{ text: string; start: number }> =>
  [...text.matchAll(JA_RUN)].map((m) => ({ text: m[0], start: m.index }));
