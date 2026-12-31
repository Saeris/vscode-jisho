import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { HOVER_DATA_ID, type PreviewHovers } from "../../shared/previewHovers";
import type { HoverDeps } from "../hoverProvider";
import { DictionaryError } from "../lifecycle";
import {
  PreviewHoverProvider,
  openableLinks,
  pageRuns,
  type PreviewHoverOptions
} from "../previewHovers";

const refreshes = vi.hoisted(() => ({ count: 0 }));
const switches = { on: true };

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
  class Range {
    start: Position;
    end: Position;
    constructor(a: number, b: number, c: number, d: number) {
      this.start = new Position(a, b);
      this.end = new Position(c, d);
    }
  }
  class Hover {
    contents: MarkdownString[];
    range: Range;
    constructor(contents: MarkdownString, range: Range) {
      this.contents = [contents];
      this.range = range;
    }
  }
  class CancellationTokenSource {
    token = { isCancellationRequested: false };
    cancel(): void {
      this.token.isCancellationRequested = true;
    }
    dispose(): void {
      this.token = { ...this.token };
    }
  }
  return {
    MarkdownString,
    Position,
    Range,
    Hover,
    CancellationTokenSource,
    env: { uriScheme: "vscode" },
    commands: {
      executeCommand: async () => {
        refreshes.count++;
      }
    }
  };
});
vi.mock("../log", () => ({ log: () => ({ warn: () => undefined }) }));

const fakeDeps = (overrides: Partial<HoverDeps> = {}): HoverDeps => ({
  hoverEnabled: () => true,
  grammarEnabled: () => true,
  segment: vi.fn<HoverDeps["segment"]>(async (text) => [
    { surface: text, lemma: text, reading: "", pos: "noun", parts: [] }
  ]),
  search: async (lookup) => [{ id: lookup, headword: lookup, common: true }],
  resolveByLemma: async (lemma) => ({
    id: lemma,
    headword: lemma,
    common: true
  }),
  // Only the fields the card reads.
  getWord: vi.fn<HoverDeps["getWord"]>(
    async () => ({ kana: [], senses: [] }) as never
  ),
  ...overrides
});

/** A tokenizer for which every character is a word. */
const eachCharacter: HoverDeps["segment"] = async (text) =>
  Array.from(text, (word) => ({
    surface: word,
    lemma: word,
    reading: "",
    pos: "noun",
    parts: []
  }));

/** A stand-in for the preview's markdown-it, which knows paragraphs only. The real one is driven by the E2E tests. */
class FakeMarkdown {
  renderer = {
    render: (blocks: string[], _options?: unknown, _env?: unknown): string =>
      blocks.join("")
  };

  render(text: string, env: object = {}): string {
    const blocks = text.split("\n\n").map((block) => `<p>${block}</p>\n`);
    return this.renderer.render(blocks, {}, env);
  }
}

const pause = async (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** A preview: renders as VS Code does, naming the document. */
const preview = (
  deps: HoverDeps,
  options: Partial<PreviewHoverOptions> = {}
) => {
  const provider = new PreviewHoverProvider({
    deps,
    enabled: () => switches.on,
    refreshMs: 0,
    editRefreshMs: 0,
    ...options
  });
  const md = provider.extendMarkdownIt(new FakeMarkdown());
  const render = (text: string, file = "notes.md"): string =>
    md.render(text, {
      currentDocument: `file:///${file}`,
      resourceProvider: {}
    });
  const hovers = (text: string, file?: string): PreviewHovers | null => {
    const json = /data-hovers="(?<json>[^"]*)"/.exec(render(text, file))?.groups
      ?.json;
    return json === undefined
      ? null
      : JSON.parse(json.replaceAll("&quot;", '"').replaceAll("&amp;", "&"));
  };
  return { provider, md, render, hovers };
};

describe("pageRuns", () => {
  it("reads a word through the markup inside it", () => {
    // WHY: emphasis and ruby must not split a word, or its halves are looked up instead. The reading in <rt> is not text of the sentence.
    expect(
      pageRuns(
        "<p>彼に<em>遅れない</em>ように</p><p><ruby>食<rt>た</rt></ruby>べる</p>"
      )
    ).toEqual(["彼に遅れないように", "食べる"]);
  });

  it("does not join the words of neighbouring blocks", () => {
    // WHY: two list items are two texts, even with no space between their tags.
    expect(pageRuns("<li>犬</li><li>猫</li>一<br>二")).toEqual([
      "犬",
      "猫",
      "一",
      "二"
    ]);
  });

  it("ends a reading where the ruby does, when its end tag is left out", () => {
    // WHY: HTML allows `<rt>` without `</rt>`. Waiting for the end tag dropped the rest of the page.
    expect(
      pageRuns("<ruby>君<rt>くん</ruby>は<ruby>猫<rp>(<rt>ねこ<rp>)</ruby>だ")
    ).toEqual(["君は猫だ"]);
  });

  it("ignores Japanese in attributes and comments", () => {
    // WHY: nobody can point at an alt text or a link title, so looking them up is wasted work.
    expect(pageRuns('<img alt="犬"><a title="猫">鳥</a><!-- 魚 -->')).toEqual([
      "鳥"
    ]);
  });
});

describe("openableLinks", () => {
  it("turns the command link into one the preview can open", () => {
    // WHY: the preview drops `command:` links, so "Open in Jisho" would do nothing.
    const args = encodeURIComponent(JSON.stringify("食べる"));
    expect(
      openableLinks(
        `<a href="command:vscode-jisho.lookupText?${args}">Open in Jisho</a>`
      )
    ).toBe(
      `<a href="vscode://saeris.vscode-jisho/lookup?${encodeURIComponent("食べる")}">Open in Jisho</a>`
    );
  });
});

describe("previewHoverProvider", () => {
  beforeEach(() => {
    refreshes.count = 0;
    switches.on = true;
  });

  it("fills in the hovers once they are looked up, then settles", async () => {
    // WHY: the first render cannot wait for the dictionary. A refresh must follow, and only one: refreshing for a page with nothing new would loop forever.
    const { hovers } = preview(fakeDeps());
    expect(hovers("猫はいる")?.runs).toEqual({});
    await vi.waitFor(() => expect(refreshes.count).toBe(1));
    expect(hovers("猫はいる")?.runs["猫はいる"]).toHaveLength(4);
    await pause(20);
    expect(refreshes.count).toBe(1);
  });

  it("looks a repeated word up once", async () => {
    // WHY: every character is asked about separately, so without sharing a long page would query the dictionary thousands of times.
    const deps = fakeDeps();
    preview(deps).render("猫はいる\n\n猫はいる。猫はいる");
    await vi.waitFor(() => expect(refreshes.count).toBe(1));
    expect(deps.getWord).toHaveBeenCalledOnce();
  });

  it("leaves other HTML alone", () => {
    // WHY: `markdown.api.render` serves other extensions from the same engine, and our data has no place in their output.
    const { md } = preview(fakeDeps());
    expect(md.render("猫はいる", {})).not.toContain(HOVER_DATA_ID);
    expect(
      md.render("猫はいる", { currentDocument: "file:///notes.md" })
    ).not.toContain(HOVER_DATA_ID);
  });

  it("does nothing on a Chinese page, or with hovers off", () => {
    // WHY: Chinese shares the kanji, so a long Chinese page would be looked up word by word in a Japanese dictionary.
    expect(preview(fakeDeps()).hovers("今天天气很好")).toBeNull();
    const off = preview(fakeDeps({ hoverEnabled: () => false }));
    expect(off.hovers("猫はいる")).toBeNull();
  });

  it("does not retry a lasting failure by itself", async () => {
    // WHY: asking again can restart a 320 MB download that just failed. Only the reader rendering the page again may do that.
    const search = vi.fn<() => Promise<never>>(async () => {
      throw new DictionaryError("io", "broken");
    });
    preview(fakeDeps({ search, resolveByLemma: search })).render("猫はいる");
    await vi.waitFor(() => expect(search.mock.calls.length).toBeGreaterThan(0));
    await pause(20);
    expect(refreshes.count).toBe(0);
  });

  it("waits for the typing to pause before it reloads the page", async () => {
    // WHY: a refresh reloads the whole preview. After every lookup, that is a reload at each pause between words while the reader types.
    const { hovers } = preview(fakeDeps(), { refreshMs: 400 });
    hovers("猫はいる");
    await pause(250);
    hovers("猫はいるよ");
    await pause(200);
    expect(refreshes.count).toBe(0);
    await vi.waitFor(() => expect(refreshes.count).toBe(1));
  });

  it("does not reload a page for hovers its next edit brings", async () => {
    // WHY: an edit patches the page, and a refresh reloads it: opened sections close and the selection is lost. Someone who writes Japanese beside the preview would lose them at every pause.
    const { hovers } = preview(fakeDeps(), { editRefreshMs: 100 });
    hovers("猫はいる");
    await vi.waitFor(() => expect(refreshes.count).toBe(1));
    hovers("猫はいる");
    hovers("猫はいるよ");
    await pause(50);
    expect(refreshes.count).toBe(1);
    expect(hovers("猫はいるよ\n\nok")?.runs["猫はいるよ"]).toHaveLength(5);
    await pause(150);
    expect(refreshes.count).toBe(1);
  });

  it("reloads an edited page once it is left alone", async () => {
    // WHY: a file rewritten by another program has no next edit, and its new words would never get a hover.
    const { hovers } = preview(fakeDeps(), { editRefreshMs: 100 });
    hovers("猫はいる");
    await vi.waitFor(() => expect(refreshes.count).toBe(1));
    hovers("猫はいる");
    hovers("犬もいる");
    await pause(50);
    expect(refreshes.count).toBe(1);
    await vi.waitFor(() => expect(refreshes.count).toBe(2));
  });

  it("does not make a newly opened page wait as long as an edited one", async () => {
    // WHY: until its refresh a new page has no hovers at all, whatever other page is open.
    const { hovers } = preview(fakeDeps(), { editRefreshMs: 60_000 });
    hovers("猫はいる");
    await vi.waitFor(() => expect(refreshes.count).toBe(1));
    hovers("猫はいる");
    hovers("犬もいる", "other.md");
    await vi.waitFor(() => expect(refreshes.count).toBe(2));
  });

  it("draws the page once the dictionary works, and does not ask for it meanwhile", async () => {
    // WHY: the page was drawn without hovers and nothing else would draw it again. Asking in the meantime could restart a download that failed.
    let ready = false;
    const getWord = vi.fn<HoverDeps["getWord"]>(async () => {
      if (!ready) throw new DictionaryError("not-ready", "wait");
      return { kana: [], senses: [] } as never;
    });
    const { provider, hovers } = preview(fakeDeps({ getWord }));
    hovers("猫はいる");
    await vi.waitFor(() => expect(getWord).toHaveBeenCalledOnce());
    provider.dictionaryChanged("downloading");
    provider.dictionaryChanged("failed");
    await pause(20);
    expect(getWord).toHaveBeenCalledOnce();
    expect(refreshes.count).toBe(0);
    ready = true;
    provider.dictionaryChanged("ready");
    expect(refreshes.count).toBe(1);
    hovers("猫はいる");
    await vi.waitFor(() => expect(refreshes.count).toBe(2));
    expect(hovers("猫はいる")?.runs["猫はいる"]).toHaveLength(4);
  });

  it("does not reload for a dictionary that was only being opened", async () => {
    // WHY: the first lookup of a session is what opens the dictionary. Treating that as news would reload every page twice.
    const { provider, hovers } = preview(fakeDeps());
    hovers("猫はいる");
    provider.dictionaryChanged("opening");
    provider.dictionaryChanged("ready");
    await vi.waitFor(() => expect(refreshes.count).toBe(1));
    await pause(20);
    expect(refreshes.count).toBe(1);
  });

  it("asks an updated dictionary again", async () => {
    // WHY: answers are kept for the session, so after an update the preview would show the old dictionary's until the window is reloaded.
    const deps = fakeDeps();
    const { provider, hovers } = preview(deps);
    hovers("猫はいる");
    await vi.waitFor(() => expect(refreshes.count).toBe(1));
    provider.dictionaryChanged("swapping");
    provider.dictionaryChanged("ready");
    expect(refreshes.count).toBe(2);
    expect(hovers("猫はいる")?.runs).toEqual({});
    await vi.waitFor(() => expect(deps.getWord).toHaveBeenCalledTimes(2));
  });

  it("keeps the page's lookups when an old one fails after a release", async () => {
    // WHY: an update closes the dictionary under a lookup in progress. Its failure must not cancel the lookups of the page drawn since.
    const first = Promise.withResolvers<never>();
    const getWord = vi
      .fn<HoverDeps["getWord"]>(async () => ({ kana: [], senses: [] }) as never)
      .mockReturnValueOnce(first.promise);
    const { provider, hovers } = preview(fakeDeps({ getWord }));
    hovers("猫はいる");
    await vi.waitFor(() => expect(getWord).toHaveBeenCalledOnce());
    provider.reset();
    hovers("猫はいる");
    first.reject(new DictionaryError("io", "closed"));
    await vi.waitFor(() => expect(refreshes.count).toBe(2));
    expect(hovers("猫はいる")?.runs["猫はいる"]).toHaveLength(4);
  });

  it("reads nothing while switched off", () => {
    // WHY: the switch exists to spare a long page its lookups, so off must mean no work at all.
    const deps = fakeDeps();
    switches.on = false;
    expect(preview(deps).hovers("猫はいる")).toBeNull();
    expect(deps.segment).not.toHaveBeenCalled();
  });

  it("never reloads a preview while switched off", async () => {
    // WHY: a reload closes what the reader opened, and that is a reason to turn the hovers off. Other settings and dictionary updates must not bring it back.
    const { provider, hovers } = preview(fakeDeps());
    hovers("猫はいる");
    // Turned off with a refresh still due: the one that removes the hovers is the last.
    switches.on = false;
    provider.reset();
    expect(refreshes.count).toBe(1);
    hovers("猫はいる");
    provider.reset();
    provider.dictionaryChanged("swapping");
    provider.dictionaryChanged("ready");
    await pause(20);
    expect(refreshes.count).toBe(1);
    // On again, the open pages need their hovers back.
    switches.on = true;
    provider.reset();
    expect(refreshes.count).toBe(2);
  });

  it("fetches a word once in a session, on whatever page it appears", async () => {
    // WHY: every edit renders the page again with a new sentence, and its words are mostly ones already seen. Asking the dictionary again each time is the waste this cache is for.
    const deps = fakeDeps({ segment: eachCharacter });
    const { hovers } = preview(deps);
    hovers("猫と犬");
    await vi.waitFor(() => expect(refreshes.count).toBe(1));
    expect(deps.getWord).toHaveBeenCalledTimes(3);
    hovers("犬と猫");
    await vi.waitFor(() => expect(refreshes.count).toBe(2));
    expect(deps.getWord).toHaveBeenCalledTimes(3);
  });

  it("sends a page each card once, and only the cards it uses", async () => {
    // WHY: the cards are most of what is embedded, and the whole of it is sent again on every edit.
    const { hovers } = preview(fakeDeps({ segment: eachCharacter }));
    hovers("猫と猫\n\nは鳥");
    await vi.waitFor(() => expect(refreshes.count).toBe(1));
    const page = hovers("猫と猫");
    expect(page?.cards).toHaveLength(2);
    expect(page?.runs["猫と猫"].map((span) => span?.[2])).toEqual([0, 1, 0]);
  });

  it("keeps the answers of a page larger than the limit", async () => {
    // WHY: dropping them all made the page ask again, pass the limit again, and refresh without end.
    const { hovers } = preview(fakeDeps(), { maxRuns: 1 });
    hovers("猫はいる\n\n犬もいる");
    await vi.waitFor(() => expect(refreshes.count).toBe(1));
    expect(Object.keys(hovers("猫はいる\n\n犬もいる")?.runs ?? {})).toEqual([
      "猫はいる",
      "犬もいる"
    ]);
    await pause(20);
    expect(refreshes.count).toBe(1);
  });

  it("forgets a run that is no longer drawn, once past the limit", async () => {
    // WHY: every edit of a sentence leaves a run behind, so a long session would otherwise grow without bound.
    const { hovers } = preview(fakeDeps(), { maxRuns: 1 });
    for (const [count, text] of [
      "猫はいる",
      "犬もいる",
      "鳥がいる"
    ].entries()) {
      hovers(text);
      await vi.waitFor(() => expect(refreshes.count).toBe(count + 1));
    }
    expect(hovers("鳥がいる")?.runs["鳥がいる"]).toHaveLength(4);
    expect(hovers("猫はいる")?.runs).toEqual({});
    await vi.waitFor(() => expect(refreshes.count).toBe(4));
  });

  it("asks again after a failure", async () => {
    // WHY: answers are remembered for the session, and a remembered failure would leave a word without a hover until the window is reloaded.
    let fail = true;
    const getWord = vi.fn<HoverDeps["getWord"]>(async () => {
      if (fail) throw new DictionaryError("io", "broken");
      return { kana: [], senses: [] } as never;
    });
    const { hovers } = preview(fakeDeps({ getWord }));
    hovers("猫はいる");
    await vi.waitFor(() => expect(getWord).toHaveBeenCalledOnce());
    fail = false;
    hovers("猫はいる");
    await vi.waitFor(() => expect(refreshes.count).toBe(1));
    expect(hovers("猫はいる")?.runs["猫はいる"]).toHaveLength(4);
  });

  it("releases everything on a settings change, or when switched off", async () => {
    // WHY: turning grammar notes off must reach pages that are already open, and turning the preview's hovers off must not leave their answers in memory.
    const deps = fakeDeps();
    const { provider, hovers } = preview(deps);
    hovers("猫はいる");
    await vi.waitFor(() => expect(refreshes.count).toBe(1));
    provider.reset();
    expect(refreshes.count).toBe(2);
    expect(hovers("猫はいる")?.runs).toEqual({});
    await vi.waitFor(() => expect(refreshes.count).toBe(3));
    expect(deps.getWord).toHaveBeenCalledTimes(2);
  });
});
