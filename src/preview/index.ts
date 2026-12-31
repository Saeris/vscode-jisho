/**
 * The script VS Code loads into its Markdown preview: shows a dictionary card over a Japanese word.
 *
 * It only reads. The words were looked up by the extension host and arrive with the page (see `../shared/previewHovers`). The card lives in a shadow root outside `<body>`, so the preview's styles, its scroll sync and its content updates never touch it.
 */
import { HOVER_DATA_ID, type PreviewHovers } from "../shared/previewHovers";
import { hoverAt, type PageHover } from "./pageText";

/** VS Code's default hover delay. */
const SHOW_DELAY_MS = 300;
/** Time to move the pointer from the word to the card. */
const HIDE_DELAY_MS = 250;
const GAP_PX = 6;
const HIGHLIGHT = "vscode-jisho-word";

const CARD_CSS = `
:host { all: initial; }
.card {
  position: fixed; z-index: 2147483647; box-sizing: border-box; overflow: auto;
  width: max-content; max-width: min(34em, calc(100vw - 16px)); max-height: min(26em, calc(100vh - 16px));
  padding: 8px 12px; border-radius: 5px;
  /* The size of the page's own text (markdown.preview.fontSize), so the card is as easy to read as what it explains. */
  font: var(--markdown-font-size, 14px)/1.5 var(--vscode-font-family, sans-serif);
  color: var(--vscode-editorHoverWidget-foreground, var(--vscode-foreground));
  background: var(--vscode-editorHoverWidget-background, var(--vscode-editor-background));
  border: 1px solid var(--vscode-editorHoverWidget-border, currentColor);
  box-shadow: 0 2px 8px var(--vscode-widget-shadow, transparent);
}
.card[hidden] { display: none; }
h1 { font-size: 1.9em; font-weight: 600; line-height: 1.3; margin: 4px 0; }
h3 { font-size: 1.1em; font-weight: 600; margin: 8px 0; }
rt { font-size: 0.5em; font-weight: 400; }
p { margin: 8px 0; }
hr { border: 0; border-top: 1px solid var(--vscode-editorHoverWidget-border, currentColor); margin: 8px -12px; }
blockquote { margin: 8px 0; padding-left: 10px; border-left: 3px solid var(--vscode-textBlockQuote-border, currentColor); }
kbd { font: inherit; font-size: 0.9em; padding: 1px 5px; border-radius: 3px; border: 1px solid var(--vscode-keybindingLabel-border, currentColor); background: var(--vscode-keybindingLabel-background, transparent); }
a { color: var(--vscode-textLink-foreground); }
`;

const sheet = (css: string): CSSStyleSheet => {
  const styles = new CSSStyleSheet();
  styles.replaceSync(css);
  return styles;
};

const host = document.createElement("div");
host.id = "vscode-jisho-card";
const shadow = host.attachShadow({ mode: "open" });
shadow.adoptedStyleSheets = [sheet(CARD_CSS)];
const card = document.createElement("div");
card.className = "card";
card.lang = "ja";
card.hidden = true;
shadow.append(card);
document.documentElement.append(host);
document.adoptedStyleSheets.push(
  sheet(
    `::highlight(${HIGHLIGHT}) { background-color: var(--vscode-editor-hoverHighlightBackground, rgb(128 128 128 / 30%)); }`
  )
);

let rawHovers = "";
let hovers: PreviewHovers | undefined;

/** The page's hovers, parsed again only when an update replaced them. */
const currentHovers = (): PreviewHovers | undefined => {
  const raw = document.getElementById(HOVER_DATA_ID)?.dataset.hovers ?? "";
  if (raw !== rawHovers) {
    rawHovers = raw;
    hovers = raw === "" ? undefined : JSON.parse(raw);
  }
  return hovers;
};

const contains = (rect: DOMRect, x: number, y: number): boolean =>
  x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;

/** The character drawn at a point. A caret position is a gap BETWEEN characters, so check both sides of it. */
const characterAt = (
  x: number,
  y: number
): { node: Text; offset: number } | null => {
  const caret = document.caretPositionFromPoint(x, y);
  const node = caret?.offsetNode;
  if (!caret || !(node instanceof Text)) return null;
  for (const offset of [caret.offset, caret.offset - 1]) {
    if (offset < 0 || offset >= node.length) continue;
    const range = new Range();
    range.setStart(node, offset);
    range.setEnd(node, offset + 1);
    if ([...range.getClientRects()].some((rect) => contains(rect, x, y))) {
      return { node, offset };
    }
  }
  return null;
};

let showTimer: number | undefined;
let hideTimer: number | undefined;
/** The word whose card is open. */
let shown: Range[] = [];

const overShown = (x: number, y: number): boolean =>
  shown.some((range) =>
    [...range.getClientRects()].some((rect) => contains(rect, x, y))
  );

const cancelHide = (): void => {
  window.clearTimeout(hideTimer);
  hideTimer = undefined;
};

const close = (): void => {
  cancelHide();
  card.hidden = true;
  shown = [];
  CSS.highlights.delete(HIGHLIGHT);
};

/** Close the card, and drop a word about to be shown. Leaving a word only closes: the pointer may already rest on the next one. */
const dismiss = (): void => {
  window.clearTimeout(showTimer);
  close();
};

const show = ({ html, ranges }: PageHover, x: number, y: number): void => {
  const rects = ranges.flatMap((range) => [...range.getClientRects()]);
  // A word broken over two lines has a box on each: anchor to the one being pointed at.
  const anchor = rects.find((rect) => contains(rect, x, y)) ?? rects.at(0);
  if (anchor === undefined) return;
  cancelHide();
  // The card's text is dictionary data. The editor has VS Code sanitize a hover, and here that falls to us.
  card.setHTML(html);
  card.hidden = false;
  shown = ranges;
  card.scrollTop = 0;
  CSS.highlights.set(HIGHLIGHT, new Highlight(...ranges));
  const { width, height } = card.getBoundingClientRect();
  const above = anchor.top - GAP_PX - height;
  const below = Math.min(
    anchor.bottom + GAP_PX,
    window.innerHeight - height - 8
  );
  card.style.top = `${above >= 8 ? above : Math.max(below, 8)}px`;
  card.style.left = `${Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8))}px`;
};

const lookUp = (x: number, y: number): void => {
  const data = currentHovers();
  const character = data && characterAt(x, y);
  const hover = character && hoverAt(character.node, character.offset, data);
  if (hover) show(hover, x, y);
};

document.addEventListener("mousemove", (event) => {
  window.clearTimeout(showTimer);
  // On the card, or still on its word: a hand is never quite still, and the card must not blink under it.
  if (
    event.composedPath().includes(host) ||
    overShown(event.clientX, event.clientY)
  ) {
    cancelHide();
    return;
  }
  if (!card.hidden) hideTimer ??= window.setTimeout(close, HIDE_DELAY_MS);
  // A held button is a selection being dragged.
  if (event.buttons !== 0) return;
  showTimer = window.setTimeout(
    () => lookUp(event.clientX, event.clientY),
    SHOW_DELAY_MS
  );
});
document.documentElement.addEventListener("mouseleave", dismiss);
document.addEventListener("mousedown", (event) => {
  if (!event.composedPath().includes(host)) dismiss();
});
// The preview opens the source at a double click anywhere on the page. In the card it selects a word.
host.addEventListener("dblclick", (event) => event.stopPropagation());
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") dismiss();
});
// The card is placed against the window, so scrolling the page would leave it behind. Scrolling the card itself does not reach here: scroll events inside a shadow root stay there.
window.addEventListener("scroll", dismiss, { passive: true });
window.addEventListener("vscode.markdown.updateContent", dismiss);
