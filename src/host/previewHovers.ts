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
  textRuns,
  type PreviewHovers,
  type PreviewSpan
} from "../shared/previewHovers";
import type { DictionaryStatus } from "../shared/messages";

/** The part of the preview's own markdown-it that we touch. It is VS Code's copy: this extension ships none. */
export interface PreviewMarkdown {
  renderer: {
    render: (tokens: never[], options: never, env?: never) => string;
  };
}

/** Only the preview names the document it renders and brings the provider of that document's resources. `markdown.api.render` serves other extensions from the same engine, and gets its HTML unchanged. */
const isPreviewRender = (env: unknown): boolean =>
  typeof env === "object" &&
  env !== null &&
  "currentDocument" in env &&
  env.currentDocument !== undefined &&
  "resourceProvider" in env &&
  env.resourceProvider !== undefined;

/** What each character of a run answers with. The card is a number in the provider's store, where each distinct card is kept once. */
type RunHovers = Array<PreviewSpan | null>;

/** Runs kept between renders. Past this the ones no preview has drawn lately are dropped, so a long session stays bounded: every edit of a sentence leaves a run behind. */
const MAX_CACHED_RUNS = 20_000;
/** Runs looked up at once: enough to keep the dictionary worker busy without flooding it. */
const BATCH_SIZE = 16;
/** How often to look whether the dictionary has finished downloading. */
const NOT_READY_RETRY_MS = 5000;
/** How long no page must have been rendered before the previews are refreshed. Longer than the preview's own wait after a keystroke. */
const REFRESH_DELAY_MS = 500;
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
  return [...new Set(textRuns(text).map((run) => run.text))];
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
  cardOf: (markdown: string) => number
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

/** The runs' hovers as the hidden element the preview's script reads, with only the cards this page uses. */
const embed = (
  known: Map<string, RunHovers>,
  store: readonly string[]
): string => {
  const numbers = new Map<number, number>();
  const cards: string[] = [];
  const runs: PreviewHovers["runs"] = {};
  for (const [run, hovers] of known) {
    runs[run] = hovers.map((span): PreviewSpan | null => {
      if (span === null) return null;
      const [start, end, stored] = span;
      let card = numbers.get(stored);
      if (card === undefined) {
        card = cards.length;
        numbers.set(stored, card);
        cards.push(store[stored]);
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
  /** Where the dictionary is, read without asking for it: asking starts a failed download again. */
  dictionaryState: () => DictionaryStatus["state"];
  /** The limit and the waits. The tests shorten them. */
  maxRuns?: number;
  refreshMs?: number;
  retryMs?: number;
}

export class PreviewHoverProvider implements vscode.Disposable {
  #options: Required<PreviewHoverOptions>;
  #cache = new Map<string, RunHovers>();
  /** Every distinct card, once. */
  #cards: string[] = [];
  /** Each card's place in `#cards`. */
  #cardNumbers = new Map<string, number>();
  /** The dictionary's answers so far, so a word is fetched once in a session. */
  #words: WordLookups;
  /** The kept runs a preview has drawn since the last trim. */
  #drawn = new Set<string>();
  #pending = new Set<string>();
  #working = false;
  #retry: NodeJS.Timeout | undefined;
  /** Renders the cards. There is none until the preview has handed over its engine. */
  #cardEngine: CardMarkdown | undefined;
  /** Set while a refresh waits for the renders to pause. */
  #refresh: NodeJS.Timeout | undefined;
  #cancel = new vscode.CancellationTokenSource();

  constructor(options: PreviewHoverOptions) {
    this.#options = {
      maxRuns: MAX_CACHED_RUNS,
      refreshMs: REFRESH_DELAY_MS,
      retryMs: NOT_READY_RETRY_MS,
      ...options
    };
    this.#words = this.#rememberWords();
  }

  /** Add the hovers to everything the preview renders. VS Code calls this through our exports. */
  extendMarkdownIt = <M extends PreviewMarkdown>(md: M): M => {
    this.#cardEngine = cardEngine(md);
    const { renderer } = md;
    const render = renderer.render.bind(renderer);
    renderer.render = (tokens, options, env) => {
      const html = render(tokens, options, env);
      return isPreviewRender(env) ? html + this.#hoversFor(html) : html;
    };
    return md;
  };

  /** A hover setting changed, or the preview's hovers were turned off: release every answer and draw the previews again. */
  reset(): void {
    this.#release();
    void refreshPreviews();
  }

  /**
   * Draw the previews again, once no page has been rendered for a moment.
   *
   * A refresh reloads the whole page, where an edit only patches it. After every lookup, that would be a reload at each pause in the typing. So this waits for the typing to stop, and the pages rendered until then carry what is known so far.
   */
  #refreshSoon(): void {
    clearTimeout(this.#refresh);
    this.#refresh = setTimeout(() => {
      this.#refresh = undefined;
      void refreshPreviews();
    }, this.#options.refreshMs);
    this.#refresh.unref();
  }

  /**
   * Draw the previews again when the download is done.
   *
   * This reads the state and never asks for the dictionary. Asking starts a failed download again, and only the reader rendering a page may do that.
   */
  #waitForDictionary(): void {
    clearTimeout(this.#retry);
    this.#retry = setTimeout(() => {
      const state = this.#options.dictionaryState();
      if (state === "ready") void refreshPreviews();
      else if (state !== "failed" && state !== "absent") {
        this.#waitForDictionary();
      }
    }, this.#options.retryMs);
    this.#retry.unref();
  }

  /** Stop the lookups in progress and let go of everything kept. */
  #release(): void {
    this.#cancel.cancel();
    this.#cancel.dispose();
    this.#cancel = new vscode.CancellationTokenSource();
    this.#pending.clear();
    this.#forget();
  }

  #forget(): void {
    this.#cache.clear();
    this.#drawn.clear();
    this.#cards = [];
    this.#cardNumbers.clear();
    this.#words = this.#rememberWords();
  }

  /**
   * Keep only the runs drawn since the last trim, with the cards they show.
   *
   * Not everything is dropped: an open page would then ask for all its runs again, pass the limit again, and be looked up without end.
   */
  #trim(): void {
    const kept = [...this.#cache].filter(([run]) => this.#drawn.has(run));
    const cards = this.#cards;
    this.#forget();
    for (const [run, hovers] of kept) {
      this.#cache.set(
        run,
        hovers.map((span): PreviewSpan | null =>
          span === null
            ? null
            : [span[0], span[1], this.#cardNumber(cards[span[2]])]
        )
      );
    }
  }

  /** A card's number in the store. A new card is added to it. */
  #cardNumber(html: string): number {
    let card = this.#cardNumbers.get(html);
    if (card === undefined) {
      card = this.#cards.length;
      this.#cards.push(html);
      this.#cardNumbers.set(html, card);
    }
    return card;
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
    clearTimeout(this.#retry);
    clearTimeout(this.#refresh);
    this.#release();
    this.#cancel.dispose();
  }

  #hoversFor(html: string): string {
    const { enabled, deps } = this.#options;
    if (!enabled() || !deps.hoverEnabled()) return "";
    // Still being edited: the refresh waits for this page too.
    if (this.#refresh !== undefined) this.#refreshSoon();
    const runs = pageRuns(html);
    if (!hasKana(runs)) return "";
    const known = new Map<string, RunHovers>();
    for (const run of runs) {
      const hovers = this.#cache.get(run);
      if (hovers === undefined) this.#pending.add(run);
      else {
        known.set(run, hovers);
        this.#drawn.add(run);
      }
    }
    if (this.#pending.size > 0) void this.#lookUpPending();
    return embed(known, this.#cards);
  }

  async #lookUpPending(): Promise<void> {
    const engine = this.#cardEngine;
    if (this.#working || engine === undefined) return;
    this.#working = true;
    const { hoverEnabled, grammarEnabled, segment } = this.#options.deps;
    /** This pass's cards by their Markdown, so each is rendered once. */
    const rendered = new Map<string, number>();
    const cardOf = (markdown: string): number => {
      let card = rendered.get(markdown);
      if (card === undefined) {
        card = this.#cardNumber(openableLinks(engine.render(markdown)));
        rendered.set(markdown, card);
      }
      return card;
    };
    let found = false;
    try {
      while (this.#pending.size > 0) {
        const { token } = this.#cancel;
        const deps = { hoverEnabled, grammarEnabled, segment, ...this.#words };
        const batch = [...this.#pending].slice(0, BATCH_SIZE);
        const answers = await Promise.all(
          batch.map(async (run) => lookUpRun(run, token, deps, cardOf))
        );
        // Released during the lookup: these answers follow the old settings, and their cards are gone.
        if (token.isCancellationRequested) {
          rendered.clear();
          continue;
        }
        for (const [index, run] of batch.entries()) {
          this.#cache.set(run, answers[index]);
          this.#drawn.add(run);
          this.#pending.delete(run);
        }
        found = true;
        // Tokenizing is synchronous, and this thread is shared with every other extension: let them in between batches.
        await setImmediate();
      }
    } catch (error) {
      // Dropped rather than kept, so a lasting failure is not retried until the page is next rendered.
      this.#pending.clear();
      if (error instanceof DictionaryError && error.code === "not-ready") {
        this.#waitForDictionary();
      } else log().warn(`preview hovers failed: ${String(error)}`);
    } finally {
      this.#working = false;
    }
    if (this.#cache.size > this.#options.maxRuns) this.#trim();
    if (found) this.#refreshSoon();
  }
}
