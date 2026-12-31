/**
 * Dictionary hovers for VS Code's built-in Markdown preview.
 *
 * Rendering is synchronous and a lookup is not, so a page is rendered twice: the first pass returns at once and starts looking up the runs it has not seen, and the preview is refreshed when they are ready. Each answer comes from the editor's own `provideHover`, so the two hovers cannot disagree about a word. See `../shared/previewHovers` for why the answers are embedded in the page.
 */
import { setImmediate } from "node:timers/promises";
import * as vscode from "vscode";
import { DictionaryError } from "./lifecycle";
import { log } from "./log";
import { provideHover, type HoverDeps } from "./hoverProvider";
import {
  HOVER_DATA_ID,
  isInlineTag,
  isSkippedTag,
  type PreviewHovers,
  type PreviewSpan
} from "../shared/previewHovers";
import { japaneseRuns } from "../shared/japanese";
import type { DictionaryStatus } from "../shared/messages";

/** The part of the preview's own markdown-it that we touch. It is VS Code's copy: this extension ships none. */
export interface PreviewMarkdown {
  renderer: {
    render: (tokens: never[], options: never, env?: never) => string;
  };
}

/** Only the preview names the document it renders and brings the provider of that document's resources. `markdown.api.render` serves other extensions from the same engine, and gets its HTML unchanged. */
const isPreviewRender = (
  env: unknown
): env is { currentDocument: vscode.Uri } =>
  typeof env === "object" &&
  env !== null &&
  "currentDocument" in env &&
  env.currentDocument !== undefined &&
  "resourceProvider" in env &&
  env.resourceProvider !== undefined;

/** What each character of a run answers with. */
type RunHovers = Array<[start: number, end: number, card: string] | null>;

/** Runs kept between renders. Past this the ones no preview has drawn lately are dropped, so a long session stays bounded: every edit of a sentence leaves a run behind. */
const MAX_CACHED_RUNS = 20_000;
/** Runs looked up at once: enough to keep the dictionary worker busy without flooding it. */
const BATCH_SIZE = 16;
/** How long no page must have been rendered before the previews are refreshed. Longer than the preview's own wait after a keystroke. */
const REFRESH_DELAY_MS = 500;
/** The same for a page that had all its hovers until it was edited. Longer than a pause for thought. */
const EDIT_REFRESH_DELAY_MS = 10_000;
/** `</rt>` and `</rp>` may be left out. The reading then ends where the next part of the ruby starts, or with the ruby. */
const RUBY_READING = new Set(["rt", "rp"]);

const TAG_OR_COMMENT =
  /<!--[\s\S]*?-->|<(?<close>\/?)(?<tag>[a-z][\w-]*)[^>]*>/gi;

/** Every distinct Japanese run in a rendered page, in reading order. */
export const pageRuns = (html: string): string[] => {
  let text = "";
  let cursor = 0;
  let skipping: string | undefined;
  for (const match of html.matchAll(TAG_OR_COMMENT)) {
    if (skipping === undefined) text += html.slice(cursor, match.index);
    cursor = match.index + match[0].length;
    const tag = match.at(2)?.toLowerCase();
    if (tag === undefined) continue;
    const closes = match[1] === "/";
    if (skipping !== undefined) {
      if (RUBY_READING.has(skipping)) {
        if (closes ? tag === skipping || tag === "ruby" : tag === "rb") {
          skipping = undefined;
        } else if (!closes && RUBY_READING.has(tag)) skipping = tag;
      } else if (closes && tag === skipping) skipping = undefined;
    } else if (isSkippedTag(tag)) {
      if (!closes) skipping = tag;
    } else if (!isInlineTag(tag)) text += "\n";
  }
  if (skipping === undefined) text += html.slice(cursor);
  return [...new Set(japaneseRuns(text).map((run) => run.text))];
};

/** Kana is what tells Japanese from Chinese, which shares the kanji. */
const hasKana = (runs: string[]): boolean =>
  runs.some((run) => /[ぁ-ゖァ-ヺ]/.test(run));

/** A markdown-it with nothing added to it, which renders the cards. */
interface CardMarkdown {
  render: (markdown: string) => string;
}

/**
 * An engine for the cards, of the preview's own kind.
 *
 * It is made from the instance VS Code hands over, so this extension ships no Markdown renderer. It is a new one because that instance carries the plugins of every extension, ours among them.
 */
const cardEngine = (md: PreviewMarkdown): CardMarkdown =>
  Reflect.construct(md.constructor, [{ html: true }]);

/**
 * A rendered card with links the preview can open.
 *
 * The preview does not run `command:` links, so "Open in Jisho" becomes a `vscode://` link, which the extension's URI handler answers.
 */
export const openableLinks = (html: string): string =>
  html.replaceAll(
    /href="command:vscode-jisho\.lookupText\?(?<args>[^"]*)"/g,
    (_link, args: string) => {
      const word: unknown = JSON.parse(decodeURIComponent(args));
      return `href="${vscode.env.uriScheme}://saeris.vscode-jisho/lookup?${encodeURIComponent(String(word))}"`;
    }
  );

/** Share each distinct call's answer, so a word is fetched from the dictionary once however often it appears. A failure is forgotten, so the next call asks again. */
const memoize = <A extends unknown[], R>(
  work: (...args: A) => Promise<R>
): ((...args: A) => Promise<R>) => {
  const answers = new Map<string, Promise<R>>();
  return async (...args) => {
    const key = JSON.stringify(args);
    let answer = answers.get(key);
    if (answer === undefined) answers.set(key, (answer = work(...args)));
    try {
      return await answer;
    } catch (error) {
      if (answers.get(key) === answer) answers.delete(key);
      throw error;
    }
  };
};

/** The dictionary calls of a hover, each remembered. */
type WordLookups = Pick<HoverDeps, "search" | "resolveByLemma" | "getWord">;

const lookUpRun = async (
  run: string,
  token: vscode.CancellationToken,
  deps: HoverDeps,
  cardOf: (markdown: string) => string
): Promise<RunHovers> => {
  const document = { lineAt: () => ({ text: run }) };
  // Every character below asks for the same segmentation of this run.
  const perRun = { ...deps, segment: memoize(deps.segment) };
  return Promise.all(
    // Every character, because one word can answer differently along its length: 置き gives 置く, and たい gives the note on 〜たい.
    Array.from({ length: run.length }, async (_, at) => {
      const position = new vscode.Position(0, at);
      const hover = await provideHover(document, position, token, perRun);
      if (hover?.range === undefined) return null;
      const markdown = hover.contents
        .map((part) =>
          part instanceof vscode.MarkdownString ? part.value : ""
        )
        .join("\n\n");
      return [
        hover.range.start.character,
        hover.range.end.character,
        cardOf(markdown)
      ];
    })
  );
};

const escapeAttribute = (value: string): string =>
  value.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

/** The runs' hovers as the hidden element the preview's script reads, with each card once. */
const embed = (known: Map<string, RunHovers>): string => {
  const numbers = new Map<string, number>();
  const cards: string[] = [];
  const runs: PreviewHovers["runs"] = {};
  for (const [run, hovers] of known) {
    runs[run] = hovers.map((span): PreviewSpan | null => {
      if (span === null) return null;
      const [start, end, html] = span;
      let card = numbers.get(html);
      if (card === undefined) {
        card = cards.length;
        numbers.set(html, card);
        cards.push(html);
      }
      return [start, end, card];
    });
  }
  const data: PreviewHovers = { cards, runs };
  return `<div id="${HOVER_DATA_ID}" hidden data-hovers="${escapeAttribute(JSON.stringify(data))}"></div>\n`;
};

const refreshPreviews = async (): Promise<void> => {
  try {
    await vscode.commands.executeCommand("markdown.preview.refresh");
  } catch {
    // The built-in Markdown extension is disabled, so there is no preview to draw.
  }
};

export interface PreviewHoverOptions {
  deps: HoverDeps;
  /** The preview's own switch. Off, a page is not read at all. */
  enabled: () => boolean;
  /** The limit and the waits. The tests shorten them. */
  maxRuns?: number;
  refreshMs?: number;
  editRefreshMs?: number;
}

export class PreviewHoverProvider implements vscode.Disposable {
  #options: Required<PreviewHoverOptions>;
  #cache = new Map<string, RunHovers>();
  /** Each card's HTML by its Markdown, so it is rendered once. */
  #cards = new Map<string, string>();
  /** The dictionary's answers so far, so a word is fetched once in a session. */
  #words: WordLookups;
  /** The kept runs a preview has drawn since the last trim. */
  #drawn = new Set<string>();
  #pending = new Set<string>();
  #working = false;
  /** Renders the cards. There is none until the preview has handed over its engine. */
  #cardEngine: CardMarkdown | undefined;
  /** The documents whose last render lacks hovers that were not looked up yet. */
  #incomplete = new Set<string>();
  /** The documents once drawn with every hover. What they lack since then, an edit brought. */
  #completed = new Set<string>();
  /** Set while a refresh waits for the renders to pause. */
  #refresh: NodeJS.Timeout | undefined;
  /** A lookup failed, so a page waits for a dictionary that works. */
  #failed = false;
  /** Whether the open pages may hold hovers. When not, there is nothing on them to draw again. */
  #on: boolean;
  /** The dictionary was replaced, so the answers kept are the old one's. */
  #outdated = false;
  #cancel = new vscode.CancellationTokenSource();

  constructor(options: PreviewHoverOptions) {
    this.#options = {
      maxRuns: MAX_CACHED_RUNS,
      refreshMs: REFRESH_DELAY_MS,
      editRefreshMs: EDIT_REFRESH_DELAY_MS,
      ...options
    };
    this.#words = this.#rememberWords();
    this.#on = this.#isOn();
  }

  #isOn(): boolean {
    const { enabled, deps } = this.#options;
    return enabled() && deps.hoverEnabled();
  }

  /** Add the hovers to everything the preview renders. VS Code calls this through our exports. */
  extendMarkdownIt = <M extends PreviewMarkdown>(md: M): M => {
    this.#cardEngine = cardEngine(md);
    const { renderer } = md;
    const render = renderer.render.bind(renderer);
    renderer.render = (tokens, options, env) => {
      const html = render(tokens, options, env);
      const source: unknown = env;
      return isPreviewRender(source)
        ? html + this.#hoversFor(html, source.currentDocument.toString())
        : html;
    };
    return md;
  };

  /**
   * A hover setting changed, or the preview's hovers were turned off: release every answer and draw the previews again.
   *
   * With the hovers off before and after, the previews are left alone: a refresh reloads the page, and someone who turned them off may have done so to be rid of that.
   */
  reset(): void {
    const wasOn = this.#on;
    this.#on = this.#isOn();
    this.#release();
    if (wasOn || this.#on) void refreshPreviews();
  }

  /**
   * The dictionary changed state. Once it works, draw the pages that waited for it, and those whose answers came from the one it replaced.
   *
   * Nothing here asks for the dictionary, so a failed download is not started again.
   */
  dictionaryChanged = (state: DictionaryStatus["state"]): void => {
    if (state === "swapping") this.#outdated = true;
    if (state !== "ready") return;
    if (this.#outdated) this.reset();
    else if (this.#failed) {
      this.#failed = false;
      void refreshPreviews();
    }
  };

  /**
   * Draw the previews again, once no page has been rendered for a moment.
   *
   * A refresh reloads the whole page, where an edit only patches it: it closes what the reader opened and drops their selection. A page that is being opened needs one, to show any hovers. A page that is being edited gets the answers with its next edit, so it is reloaded only when it is left alone for much longer.
   */
  #refreshSoon(): void {
    clearTimeout(this.#refresh);
    const { refreshMs, editRefreshMs } = this.#options;
    const edited = this.#incomplete.isSubsetOf(this.#completed);
    this.#refresh = setTimeout(
      () => {
        this.#refresh = undefined;
        // A page still open comes back here when it is rendered. One closed by now must not be waited for.
        this.#incomplete.clear();
        void refreshPreviews();
      },
      edited ? editRefreshMs : refreshMs
    );
    this.#refresh.unref();
  }

  /** No page lacks a hover any more, so there is nothing to refresh for. */
  #cancelRefresh(): void {
    clearTimeout(this.#refresh);
    this.#refresh = undefined;
  }

  /** Stop the lookups in progress and let go of everything kept. */
  #release(): void {
    this.#cancel.cancel();
    this.#cancel.dispose();
    this.#cancel = new vscode.CancellationTokenSource();
    this.#cancelRefresh();
    this.#pending.clear();
    this.#incomplete.clear();
    this.#completed.clear();
    this.#cache.clear();
    this.#drawn.clear();
    this.#failed = false;
    this.#outdated = false;
    this.#forgetWords();
  }

  #forgetWords(): void {
    this.#cards.clear();
    this.#words = this.#rememberWords();
  }

  /**
   * Keep only the runs drawn since the last trim.
   *
   * Not everything is dropped: an open page would then ask for all its runs again, pass the limit again, and be looked up without end.
   */
  #trim(): void {
    for (const run of this.#cache.keys()) {
      if (!this.#drawn.has(run)) this.#cache.delete(run);
    }
    this.#drawn.clear();
    this.#forgetWords();
  }

  #rememberWords(): WordLookups {
    const { search, resolveByLemma, getWord } = this.#options.deps;
    return {
      search: memoize(search),
      resolveByLemma: memoize(resolveByLemma),
      getWord: memoize(getWord)
    };
  }

  dispose(): void {
    this.#release();
    this.#cancel.dispose();
  }

  #hoversFor(html: string, page: string): string {
    if (!this.#isOn()) return "";
    const onPage = pageRuns(html);
    const runs = hasKana(onPage) ? onPage : [];
    const known = new Map<string, RunHovers>();
    for (const run of runs) {
      const hovers = this.#cache.get(run);
      if (hovers === undefined) this.#pending.add(run);
      else {
        known.set(run, hovers);
        this.#drawn.add(run);
      }
    }
    if (known.size === runs.length) {
      this.#incomplete.delete(page);
      this.#completed.add(page);
    } else this.#incomplete.add(page);
    if (this.#refresh !== undefined) {
      // Still being edited: the refresh waits for this page too, unless this render brought all it was for.
      if (this.#incomplete.size > 0) this.#refreshSoon();
      else this.#cancelRefresh();
    }
    if (this.#pending.size > 0) void this.#lookUpPending();
    return runs.length > 0 ? embed(known) : "";
  }

  async #lookUpPending(): Promise<void> {
    const engine = this.#cardEngine;
    if (this.#working || engine === undefined) return;
    this.#working = true;
    const { hoverEnabled, grammarEnabled, segment } = this.#options.deps;
    const cardOf = (markdown: string): string => {
      let card = this.#cards.get(markdown);
      if (card === undefined) {
        card = openableLinks(engine.render(markdown));
        this.#cards.set(markdown, card);
      }
      return card;
    };
    let found = false;
    while (this.#pending.size > 0) {
      const { token } = this.#cancel;
      const deps = { hoverEnabled, grammarEnabled, segment, ...this.#words };
      const batch = [...this.#pending].slice(0, BATCH_SIZE);
      try {
        const answers = await Promise.all(
          batch.map(async (run) => lookUpRun(run, token, deps, cardOf))
        );
        // Released during the lookup: these answers follow the old settings or the old dictionary.
        if (token.isCancellationRequested) continue;
        for (const [index, run] of batch.entries()) {
          this.#cache.set(run, answers[index]);
          this.#drawn.add(run);
          this.#pending.delete(run);
        }
        found = true;
      } catch (error) {
        // Released during the lookup, so this failure says nothing about the runs waiting now.
        if (token.isCancellationRequested) continue;
        // Dropped rather than kept, so a lasting failure is not retried until the page is next rendered.
        this.#pending.clear();
        this.#failed = true;
        // A dictionary that is not installed, or still downloading, is no fault to report.
        if (!(error instanceof DictionaryError && error.code === "not-ready")) {
          log().warn(`preview hovers failed: ${String(error)}`);
        }
      }
      // Tokenizing is synchronous, and this thread is shared with every other extension: let them in between batches.
      await setImmediate();
    }
    this.#working = false;
    if (this.#cache.size > this.#options.maxRuns) this.#trim();
    if (found && this.#incomplete.size > 0) this.#refreshSoon();
  }
}
