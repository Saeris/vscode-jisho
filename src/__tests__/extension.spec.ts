import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { HostPush } from "../shared/messages";

/**
 * What `activate` connects: a command or a link to what it does. Each half has its own tests, and none of them failed when the two came apart.
 *
 * The tokenizer, the settings and the word under the cursor are the real ones. The panel and the features that repaint the editor are not started.
 */

type Handler = (...args: unknown[]) => unknown;

const host = vi.hoisted(() => {
  const pushed: unknown[] = [];
  const disposable = { dispose: (): void => undefined };
  const ignore = disposable.dispose;
  // Functions, because `new` returns the object that one gives back.
  function panel(): object {
    return {
      dictionaries: {},
      hoverDeps: { hoverEnabled: () => true },
      push: (message: unknown) => pushed.push(message),
      onWordsState: () => disposable,
      warmDictionary: async () => undefined,
      dispose: ignore
    };
  }
  function decorator(): object {
    return { refreshAll: ignore, dispose: ignore };
  }
  return {
    commands: new Map<string, (...args: unknown[]) => unknown>(),
    openUri: undefined as
      | ((uri: { path: string; query: string }) => void)
      | undefined,
    editor: undefined as object | undefined,
    settings: new Map<string, unknown>(),
    statusBar: [] as string[],
    pushed,
    ignore,
    disposable,
    panel,
    decorator
  };
});

/** The defaults VS Code reads from package.json when the user has set nothing. */
const { contributes } = JSON.parse(
  readFileSync(join(process.cwd(), "package.json"), "utf8")
) as {
  contributes: {
    commands: { command: string }[];
    configuration: { properties: Record<string, { default?: unknown }> };
  };
};

vi.mock("vscode", () => {
  const { disposable, ignore } = host;
  const listen = () => disposable;
  return {
    CancellationTokenSource: class {
      token = {};
      cancel = ignore;
      dispose = ignore;
    },
    ExtensionMode: { Production: 1, Development: 2 },
    ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 },
    Uri: {
      joinPath: (base: { fsPath: string }, ...parts: string[]) => ({
        fsPath: [base.fsPath, ...parts].join("/")
      })
    },
    commands: {
      registerCommand: (id: string, handler: Handler) => {
        host.commands.set(id, handler);
        return disposable;
      }
    },
    languages: { registerHoverProvider: () => disposable },
    window: {
      get activeTextEditor() {
        return host.editor;
      },
      visibleTextEditors: [],
      createOutputChannel: () => ({ info: ignore, error: ignore }),
      registerWebviewViewProvider: () => disposable,
      registerUriHandler: (handler: {
        handleUri: (uri: { path: string; query: string }) => void;
      }) => {
        host.openUri = handler.handleUri;
        return disposable;
      },
      setStatusBarMessage: (message: string) => {
        host.statusBar.push(message);
        return disposable;
      },
      onDidChangeVisibleTextEditors: listen,
      onDidChangeTextEditorVisibleRanges: listen
    },
    workspace: {
      onDidChangeConfiguration: listen,
      onDidChangeTextDocument: listen,
      getConfiguration: () => ({
        get: (key: string, fallback: unknown) =>
          host.settings.get(key) ??
          contributes.configuration.properties[`vscode-jisho.${key}`]
            ?.default ??
          fallback,
        inspect: () => undefined,
        update: async (key: string, value: unknown) => {
          host.settings.set(key, value);
        }
      })
    }
  };
});
vi.mock("../host/webviewHost", () => ({ JishoViewProvider: host.panel }));
vi.mock("../host/posDecorations", () => ({ PosDecorator: host.decorator }));
vi.mock("../host/report", () => ({
  // `activate` catches what it throws, to report it. Here that has to fail the test.
  showReportableError: (
    _context: unknown,
    _message: string,
    error: unknown
  ) => {
    throw error;
  },
  openIssueReport: () => undefined
}));
vi.mock("../host/dictionaryUpdate", () => ({
  checkForDictionaryUpdate: async () => undefined,
  sweepDictionaryStorage: async () => undefined
}));

const root = process.cwd();
const { activate } = await import("../extension");

const run = async (id: string): Promise<void> => {
  await host.commands.get(`vscode-jisho.${id}`)?.();
};

/** An editor whose cursor is in a line, with nothing selected. */
const cursorIn = (text: string, character: number): void => {
  host.editor = {
    document: { getText: () => "", lineAt: () => ({ text }) },
    selection: { active: { line: 0, character } }
  };
};

/** An editor with this text selected. */
const selected = (text: string): void => {
  host.editor = { document: { getText: () => text }, selection: {} };
};

const pushes = (): HostPush[] => host.pushed as HostPush[];

describe("the extension", () => {
  beforeEach(() => {
    host.commands.clear();
    host.settings.clear();
    host.statusBar.length = 0;
    host.pushed.length = 0;
    host.editor = undefined;
    const subscriptions: { dispose: () => void }[] = [];
    activate({
      subscriptions,
      extensionMode: 1,
      extensionUri: { fsPath: root }
    } as never);
    // The timers that warm the dictionary and check for an update.
    for (const subscription of subscriptions) subscription.dispose();
  });

  describe("activation", () => {
    it("gives every command in the Command Palette something to do", () => {
      // WHY: a command in package.json that nothing registers is offered, and then fails with "command not found".
      const missing = contributes.commands
        .map(({ command }) => command)
        .filter((id) => !host.commands.has(id));
      expect(missing).toEqual([]);
    });
  });

  describe("speak Selection", () => {
    it("says the word as it is written, while Look Up searches its dictionary form", async () => {
      // WHY: with 食べました under the cursor, reading 食べる aloud would say a word that is not on the page.
      cursorIn("魚を食べました。", 4);
      await run("speakSelection");
      await run("lookupSelection");
      expect(pushes()).toEqual([
        { type: "hostPush", action: "speak", text: "食べました" },
        { type: "hostPush", action: "search", text: "食べる" }
      ]);
    });

    it("says exactly the selected text", async () => {
      // WHY: a selection is a choice, so it is not cut to one word.
      selected("今日はいい天気ですね");
      await run("speakSelection");
      expect(pushes()).toEqual([
        { type: "hostPush", action: "speak", text: "今日はいい天気ですね" }
      ]);
    });

    it("does nothing when there is no Japanese under the cursor", async () => {
      // WHY: an empty push would open the panel and speak nothing.
      cursorIn("plain English", 3);
      await run("speakSelection");
      expect(pushes()).toEqual([]);
    });
  });

  describe("toggle Japanese in Code Comments", () => {
    it("turns the setting on and off again, and says which", async () => {
      // WHY: the change is often invisible (no Japanese on screen), so the message is the only sign that the command worked.
      await run("toggleCodeComments");
      const first = host.settings.get("highlighting.codeComments");
      await run("toggleCodeComments");
      expect([first, host.settings.get("highlighting.codeComments")]).toEqual([
        true,
        false
      ]);
      expect(host.statusBar).toEqual([
        "Jisho: Japanese in code comments on",
        "Jisho: Japanese in code comments off"
      ]);
    });

    it("leaves the highlighting of prose as it is", async () => {
      // WHY: they are two settings, and the commands differ by one word.
      await run("toggleCodeComments");
      expect([...host.settings.keys()]).toEqual(["highlighting.codeComments"]);
    });
  });

  describe("the link from the Markdown preview", () => {
    it("searches for the word in the link", () => {
      host.openUri?.({ path: "/lookup", query: "食べる" });
      expect(pushes()).toEqual([
        { type: "hostPush", action: "search", text: "食べる" }
      ]);
    });

    it("ignores a link that is not a lookup, and cuts a long one", () => {
      // WHY: any web page can open a `vscode://` link, so what arrives here is not only what our own hovers write.
      host.openUri?.({ path: "/other", query: "食べる" });
      host.openUri?.({ path: "/lookup", query: "" });
      expect(pushes()).toEqual([]);
      host.openUri?.({ path: "/lookup", query: "あ".repeat(5000) });
      expect(pushes()[0].text).toHaveLength(100);
    });
  });
});
