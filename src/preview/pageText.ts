/** Finding the embedded hover for a place in the rendered page. Kept apart from the card so it is tested without a pointer. */
import { japaneseRuns } from "../shared/japanese";
import {
  isInlineTag,
  isSkippedTag,
  type PreviewHovers
} from "../shared/previewHovers";

interface Piece {
  node: Text;
  /** Where the node's text starts in the block's text. */
  start: number;
}

export interface PageHover {
  html: string;
  /** The word on the page: several ranges when markup such as ruby divides it. */
  ranges: Range[];
}

/** The nearest element that is not inline: a word never reaches outside it. */
const blockOf = (node: Node): Element | null => {
  let element = node.parentElement;
  while (element !== null && isInlineTag(element.tagName)) {
    element = element.parentElement;
  }
  return element;
};

const blockText = (block: Element): { text: string; pieces: Piece[] } => {
  const pieces: Piece[] = [];
  let text = "";
  const visit = (parent: Node): void => {
    for (const node of parent.childNodes) {
      if (node instanceof Text) {
        pieces.push({ node, start: text.length });
        text += node.data;
      } else if (node instanceof Element && !isSkippedTag(node.tagName)) {
        const inline = isInlineTag(node.tagName);
        if (!inline) text += "\n";
        visit(node);
        if (!inline) text += "\n";
      }
    }
  };
  visit(block);
  return { text, pieces };
};

export const hoverAt = (
  node: Text,
  offset: number,
  hovers: PreviewHovers
): PageHover | null => {
  const block = blockOf(node);
  if (block === null) return null;
  const { text, pieces } = blockText(block);
  const piece = pieces.find((p) => p.node === node);
  if (piece === undefined) return null;
  const at = piece.start + offset;
  const run = japaneseRuns(text).find(
    (r) => at >= r.start && at < r.start + r.text.length
  );
  if (run === undefined || !Object.hasOwn(hovers.runs, run.text)) return null;
  const span = hovers.runs[run.text][at - run.start];
  if (span === null) return null;

  const start = run.start + span[0];
  const end = run.start + span[1];
  const ranges: Range[] = [];
  for (const { node: part, start: partStart } of pieces) {
    const from = Math.max(start - partStart, 0);
    const to = Math.min(end - partStart, part.data.length);
    if (from >= to) continue;
    const range = new Range();
    range.setStart(part, from);
    range.setEnd(part, to);
    ranges.push(range);
  }
  return { html: hovers.cards[span[2]], ranges };
};
