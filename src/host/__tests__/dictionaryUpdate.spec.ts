import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { SCHEMA_VERSION } from "../../shared/schema";

// In-memory stand-in for the slice of the vscode API dictionaryUpdate uses. Files are keyed by
// fsPath; directory listings are derived from the keys under /storage.
const files = new Map<string, string>();
/** When a file was last written. Those not named here were written long ago. */
const written = new Map<string, number>();

const uri = (fsPath: string) => ({ fsPath, toString: () => fsPath });

// Mutable test doubles the mock reads from, reset per test.
const state = {
  infoMessages: [] as string[],
  warnMessages: [] as string[],
  // Response to each info prompt in order (the update flow shows two: "Update?" then "Reload?").
  // A single value repeats for every prompt.
  infoResponse: undefined as string | undefined,
  infoResponses: [] as string[],
  config: new Map<string, unknown>(),
  configUpdates: [] as { key: string; value: unknown }[],
  globalState: new Map<string, unknown>(),
  executedCommands: [] as string[]
};

vi.mock("vscode", () => ({
  Uri: {
    joinPath: (base: { fsPath: string }, ...parts: string[]) =>
      uri([base.fsPath, ...parts].join("/"))
  },
  ProgressLocation: { Notification: 15 },
  ConfigurationTarget: { Global: 1 },
  FileType: { File: 1, Directory: 2 },
  window: {
    withProgress: async (
      _opts: unknown,
      task: (p: { report: () => void }) => Promise<unknown>
    ) => task({ report: () => undefined }),
    showInformationMessage: async (message: string, ..._items: string[]) => {
      state.infoMessages.push(message);
      return state.infoResponses.length > 0
        ? state.infoResponses.shift()
        : state.infoResponse;
    },
    showWarningMessage: async (message: string) => {
      state.warnMessages.push(message);
      return undefined;
    }
  },
  commands: {
    executeCommand: async (command: string) => {
      state.executedCommands.push(command);
    }
  },
  workspace: {
    getConfiguration: () => ({
      get: (key: string, fallback: unknown) =>
        state.config.has(key) ? state.config.get(key) : fallback,
      update: async (key: string, value: unknown) => {
        state.configUpdates.push({ key, value });
      }
    }),
    fs: {
      stat: async (u: { fsPath: string }) => {
        if (!files.has(u.fsPath)) throw new Error("ENOENT");
        return { type: 1, mtime: written.get(u.fsPath) ?? 0 };
      },
      readDirectory: async (dir: { fsPath: string }) => {
        const prefix = `${dir.fsPath}/`;
        return [...files.keys()]
          .filter(
            (p) => p.startsWith(prefix) && !p.slice(prefix.length).includes("/")
          )
          .map((p) => [p.slice(prefix.length), 1] as [string, number]);
      },
      delete: async (u: { fsPath: string }) => {
        if (!files.delete(u.fsPath)) throw new Error("ENOENT");
      }
    }
  }
}));

type SwapFn = (part: string, dest: string) => Promise<void>;
const downloadMock = vi.fn<
  (destPath: string, swap?: SwapFn) => Promise<string>
>(async (destPath, swap) => {
  files.set(destPath, "downloaded");
  // Like the real download: the verified file is put in place by the swap it was given.
  await swap?.(`${destPath}.part`, destPath);
  return "remote";
});
let remoteChecks = 0;
let remoteVersion: string | undefined =
  `full schema${SCHEMA_VERSION} 2026-08-01`;
vi.mock("../log", () => ({ log: () => ({ warn: () => undefined }) }));
vi.mock(import("../download"), () => ({
  DATA_RELEASE_BASE: "https://example.test/release",
  downloadDatabase: async (
    destPath: string,
    _onProgress: unknown,
    _base: unknown,
    _prefix: unknown,
    swap?: SwapFn
  ) => (swap ? downloadMock(destPath, swap) : downloadMock(destPath)),
  fetchRemoteVersion: async () => {
    remoteChecks++;
    return remoteVersion;
  },
  readVersionSidecar: async (dbPath: string) => files.get(`${dbPath}.version`)
}));

const { checkForDictionaryUpdate, sweepDictionaryStorage } =
  await import("../dictionaryUpdate");

const context = {
  globalStorageUri: uri("/storage"),
  extensionUri: uri("/ext"),
  globalState: {
    get: (key: string, fallback: unknown) =>
      state.globalState.has(key) ? state.globalState.get(key) : fallback,
    update: async (key: string, value: unknown) => {
      state.globalState.set(key, value);
    }
  }
} as never;

const CACHED_DB = "/storage/jisho.db";
const CACHED_VERSION = "/storage/jisho.db.version";
const BUNDLED_DB = "/ext/assets/jisho.db";

describe("dictionaryUpdate", () => {
  beforeEach(() => {
    files.clear();
    written.clear();
    files.set(CACHED_DB, "installed");
    state.infoMessages = [];
    state.warnMessages = [];
    state.infoResponse = undefined;
    state.infoResponses = [];
    state.config = new Map();
    state.configUpdates = [];
    state.globalState = new Map();
    state.executedCommands = [];
    remoteVersion = `full schema${SCHEMA_VERSION} 2026-08-01`;
    remoteChecks = 0;
    downloadMock.mockClear();
  });

  describe("checkForDictionaryUpdate", () => {
    it("never prompts against a bundled (dev) dictionary", async () => {
      // WHY: F5 dev refreshes from assets/ automatically; an "update available" prompt there is noise
      // and would point at a release the dev build doesn't use.
      files.set(BUNDLED_DB, "db");
      files.set(CACHED_VERSION, `full schema${SCHEMA_VERSION} 2026-07-01`); // even with an "older" cached version
      await checkForDictionaryUpdate(context, { manual: false });
      expect(state.infoMessages).toHaveLength(0);
    });

    it("offers to update when the release has a newer version", async () => {
      // WHY: the core of the feature — a newer data version must surface as a (dismissible) prompt.
      files.set(CACHED_VERSION, `full schema${SCHEMA_VERSION} 2026-07-01`);
      state.infoResponse = "Later"; // dismiss without downloading
      await checkForDictionaryUpdate(context, { manual: false });
      expect(
        state.infoMessages.some((m) => m.includes("newer dictionary"))
      ).toBe(true);
      expect(downloadMock).not.toHaveBeenCalled();
    });

    it("never offers a dictionary built for another schema", async () => {
      // WHY: the update REPLACES the working database. Offering one this build cannot open is not a
      // failed update but a broken install — every lookup fails the schema check afterwards, and the
      // update check then reports the unreadable version as installed, so nothing leads back out.
      // This is what an installed 0.3.x would do if a new schema ever reached its release tag.
      files.set(CACHED_VERSION, `full schema${SCHEMA_VERSION} 2026-07-01`);
      remoteVersion = `full schema${SCHEMA_VERSION + 1} 2026-12-01`;
      state.infoResponse = "Update";
      await checkForDictionaryUpdate(context, { manual: false });
      expect(state.infoMessages).toHaveLength(0);
      expect(downloadMock).not.toHaveBeenCalled();
    });

    it("tells a manual check that a newer schema needs a newer extension", async () => {
      // WHY: "up to date" would be false and "update the dictionary" impossible — the only way
      // forward is a newer Jisho, so that is what the user who asked is told.
      files.set(CACHED_VERSION, `full schema${SCHEMA_VERSION} 2026-07-01`);
      remoteVersion = `full schema${SCHEMA_VERSION + 1} 2026-12-01`;
      await checkForDictionaryUpdate(context, { manual: true });
      expect(state.infoMessages.join(" ")).toMatch(/newer version of Jisho/u);
      expect(downloadMock).not.toHaveBeenCalled();
    });

    it("treats a sidecar that does not name its schema as incompatible", async () => {
      // WHY: an unverifiable shape must not get the benefit of the doubt — guessing wrong costs the
      // user their working dictionary, while declining costs them one skipped update.
      files.set(CACHED_VERSION, `full schema${SCHEMA_VERSION} 2026-07-01`);
      remoteVersion = "full 2026-12-01";
      state.infoResponse = "Update";
      await checkForDictionaryUpdate(context, { manual: false });
      expect(downloadMock).not.toHaveBeenCalled();
    });

    it("swaps an open database through its lifecycle, after the download", async () => {
      // WHY: this is the Windows update bug (audit SM-4). Windows refuses to rename onto an OPEN
      // file, and the old fix closed the databases BEFORE the download — but the download takes
      // minutes, any hover during it reopened the database, and the rename failed anyway. An open
      // database is now updated through its lifecycle, which keeps it serving through the download
      // and closes it only at the swap; the ordering of close and rename is pinned in lifecycle.spec.
      //
      // ORDER is the assertion: the download must run INSIDE the lifecycle's update, and the swap
      // after the download. A swap before the download would be the old bug under another name.
      const order: string[] = [];
      downloadMock.mockImplementation(async (dest: string, swap?: SwapFn) => {
        order.push("download");
        files.set(dest, "downloaded");
        await swap?.(`${dest}.part`, dest);
        return "remote";
      });
      const words = {
        status: { state: "ready" } as const,
        acquire: async (): Promise<void> => undefined,
        update: async (
          run: (
            swap: SwapFn,
            onProgress: (percent: number) => void
          ) => Promise<void>
        ): Promise<void> => {
          order.push("update");
          await run(
            async () => {
              order.push("swap");
            },
            () => undefined
          );
        }
      };
      files.set(CACHED_VERSION, `full schema${SCHEMA_VERSION} 2026-07-01`);
      state.infoResponse = "Update";
      try {
        await checkForDictionaryUpdate(context, {
          manual: false,
          dictionaries: { words }
        });
        expect(order).toEqual(["update", "download", "swap"]);
      } finally {
        // `mockClear` in `beforeEach` resets calls, not the implementation, so this has to put the
        // default back itself or every later test inherits the recorder.
        downloadMock.mockImplementation(async (dest: string, swap?: SwapFn) => {
          files.set(dest, "downloaded");
          await swap?.(`${dest}.part`, dest);
          return "remote";
        });
      }
    });

    it("still updates when no dictionary is open", async () => {
      // WHY: the callback is optional so the update path stays callable without a provider. A
      // required parameter would make this module depend on the webview host to do its job.
      files.set(CACHED_VERSION, `full schema${SCHEMA_VERSION} 2026-07-01`);
      state.infoResponse = "Update";
      await checkForDictionaryUpdate(context, { manual: false });
      expect(downloadMock).toHaveBeenCalledWith(CACHED_DB);
    });

    it("reopens a dictionary that failed on an old schema, once the new one lands", async () => {
      // WHY: this is how every user meets a schema change. After the extension updates, the old
      // dictionary fails to open (`schema-older`) and the panel offers this update. The download
      // fixes the file, but nothing reopened it, so the panel kept showing the failure until the
      // next search.
      const order: string[] = [];
      downloadMock.mockImplementation(async () => {
        order.push("download");
        return "remote";
      });
      const words = {
        status: {
          state: "failed",
          reason: "schema-older",
          message: "schema 6"
        } as const,
        update: async (): Promise<void> => {
          order.push("update");
        },
        acquire: async (): Promise<void> => {
          order.push("reopen");
        }
      };
      files.set(CACHED_VERSION, `full schema${SCHEMA_VERSION} 2026-07-01`);
      state.infoResponse = "Update";
      await checkForDictionaryUpdate(context, {
        manual: true,
        dictionaries: { words }
      });
      expect(order).toEqual(["download", "reopen"]);
    });

    it("leaves a dictionary nobody opened closed", async () => {
      // WHY: names are opt-in and open on first use. Updating them must not open them early.
      const opened: string[] = [];
      downloadMock.mockImplementation(async () => "remote");
      const words = {
        status: { state: "absent" } as const,
        update: async (): Promise<void> => undefined,
        acquire: async (): Promise<void> => {
          opened.push("words");
        }
      };
      files.set(CACHED_VERSION, `full schema${SCHEMA_VERSION} 2026-07-01`);
      state.infoResponse = "Update";
      await checkForDictionaryUpdate(context, {
        manual: true,
        dictionaries: { words }
      });
      expect(opened).toEqual([]);
    });

    it("throttles the automatic check to once per 24h", async () => {
      // WHY: an activation-frequency network check is wasteful; the throttle makes it daily. A check
      // that ran an hour ago must not fetch again.
      files.set(CACHED_VERSION, `full schema${SCHEMA_VERSION} 2026-07-01`);
      state.globalState.set(
        "dictionary.lastUpdateCheck",
        Date.now() - 60 * 60 * 1000 // 1h ago
      );
      await checkForDictionaryUpdate(context, { manual: false });
      expect(state.infoMessages).toHaveLength(0);
    });

    it("says so when an update fails", async () => {
      // WHY: nobody awaits the automatic check, so a failed update was an unhandled rejection and the user, who had pressed Update, heard nothing. On Windows the usual cause is another window, and only closing it helps.
      files.set(CACHED_VERSION, `full schema${SCHEMA_VERSION} 2026-07-01`);
      state.infoResponse = "Update";
      downloadMock.mockRejectedValueOnce(new Error("fetch failed"));
      await checkForDictionaryUpdate(context, { manual: false });
      expect(state.warnMessages.join(",")).toMatch(/couldn't be updated/u);

      downloadMock.mockRejectedValueOnce(
        Object.assign(new Error("rename"), { code: "EPERM" })
      );
      await checkForDictionaryUpdate(context, { manual: true });
      expect(state.warnMessages.at(-1)).toMatch(/another VS Code window/u);
      expect(state.infoMessages.join(",")).not.toMatch(/dictionary updated/u);
    });

    it("does not call a missing dictionary up to date", async () => {
      // WHY: the command can be run before the panel was ever opened.
      files.clear();
      await checkForDictionaryUpdate(context, { manual: true });
      expect(state.infoMessages.join(",")).toMatch(
        /no dictionary is installed/u
      );
    });

    it("does not reach the network by itself while no dictionary is installed", async () => {
      // WHY: the Markdown preview activates the extension for every Markdown file, so this check runs for people who have never opened Jisho. There is nothing to update for them.
      await checkForDictionaryUpdate(context, { manual: false });
      expect(remoteChecks).toBe(0);
      files.set(CACHED_VERSION, `full schema${SCHEMA_VERSION} 2026-08-01`);
      await checkForDictionaryUpdate(context, { manual: false });
      expect(remoteChecks).toBe(1);
    });

    it("ignores the throttle for a manual check", async () => {
      // WHY: the user explicitly asking must always run, regardless of when the last auto-check was.
      files.set(CACHED_VERSION, `full schema${SCHEMA_VERSION} 2026-07-01`);
      state.globalState.set("dictionary.lastUpdateCheck", Date.now());
      state.infoResponse = "Later";
      await checkForDictionaryUpdate(context, { manual: true });
      expect(
        state.infoMessages.some((m) => m.includes("newer dictionary"))
      ).toBe(true);
    });

    it("respects the autoCheck opt-out for the automatic path only", async () => {
      // WHY: "Never" disables the automatic prompt; but a manual check must still work afterward.
      files.set(CACHED_VERSION, `full schema${SCHEMA_VERSION} 2026-07-01`);
      state.config.set("vscode-jisho.dictionary.autoCheck", false);

      await checkForDictionaryUpdate(context, { manual: false });
      expect(state.infoMessages).toHaveLength(0); // auto path suppressed

      state.infoResponse = "Later";
      await checkForDictionaryUpdate(context, { manual: true });
      expect(
        state.infoMessages.some((m) => m.includes("newer dictionary"))
      ).toBe(true); // manual still runs
    });

    it("writes the opt-out setting when the user picks Never", async () => {
      // WHY: "Never" must persist so the daily prompt stops — a prompt that keeps reappearing after
      // "Never" is exactly the nag the dismissible model is meant to avoid.
      files.set(CACHED_VERSION, `full schema${SCHEMA_VERSION} 2026-07-01`);
      state.infoResponse = "Never";
      await checkForDictionaryUpdate(context, { manual: false });
      expect(state.configUpdates).toContainEqual({
        key: "vscode-jisho.dictionary.autoCheck",
        value: false
      });
    });

    it("reports up-to-date on a manual check but stays silent automatically", async () => {
      // WHY: a manual check should confirm "nothing to do"; the automatic one must never interrupt
      // when there's no news.
      files.set(CACHED_VERSION, `full schema${SCHEMA_VERSION} 2026-08-01`); // same as remote
      await checkForDictionaryUpdate(context, { manual: false });
      expect(state.infoMessages).toHaveLength(0);

      await checkForDictionaryUpdate(context, { manual: true });
      expect(state.infoMessages.some((m) => m.includes("up to date"))).toBe(
        true
      );
    });

    it("stays silent when the release is unreachable (offline)", async () => {
      // WHY: offline-first — a failed version fetch must never surface as an error on the auto path.
      files.set(CACHED_VERSION, `full schema${SCHEMA_VERSION} 2026-07-01`);
      remoteVersion = undefined;
      await checkForDictionaryUpdate(context, { manual: false });
      expect(state.infoMessages).toHaveLength(0);
      expect(state.warnMessages).toHaveLength(0);
    });

    it("downloads when the user accepts, and needs no reload", async () => {
      // WHY: accepting must actually re-download. The reload that used to follow was the "simplest
      // correct reset" for a database whose SHAPE might have changed — which the schema check now
      // rules out — and the swap reopens the new file in place, so asking for one would only
      // interrupt the user for nothing.
      files.set(CACHED_VERSION, `full schema${SCHEMA_VERSION} 2026-07-01`);
      state.infoResponses = ["Update"];
      await checkForDictionaryUpdate(context, { manual: false });
      expect(downloadMock).toHaveBeenCalledWith(CACHED_DB);
      expect(state.executedCommands).not.toContain(
        "workbench.action.reloadWindow"
      );
      expect(state.infoMessages.join(" ")).toMatch(/dictionary updated/u);
    });
  });

  describe("sweepDictionaryStorage", () => {
    it("deletes orphaned DBs and stale .part files, keeps the active ones", async () => {
      // WHY: a schema-version upgrade orphans the old ~400MB DB, and interrupted downloads leave .part
      // files — both are dead weight. But the active word DB, its sidecar, and an opt-in names DB must
      // survive (deleting the names DB would force an unwanted re-download of a feature the user chose).
      files.set(CACHED_DB, "active");
      files.set(CACHED_VERSION, `full schema${SCHEMA_VERSION} 2026-08-01`);
      files.set("/storage/jisho-names.db", "names");
      files.set("/storage/jisho-names.db.version", "names v1");
      files.set("/storage/jisho-full.db@v1.db", "orphan"); // superseded by an upgrade
      files.set("/storage/jisho.db.part", "interrupted"); // stale download
      files.set("/storage/unrelated.txt", "not ours"); // must not be touched

      await sweepDictionaryStorage(context);

      expect(files.has(CACHED_DB)).toBe(true);
      expect(files.has(CACHED_VERSION)).toBe(true);
      expect(files.has("/storage/jisho-names.db")).toBe(true);
      expect(files.has("/storage/jisho-names.db.version")).toBe(true);
      expect(files.has("/storage/jisho-full.db@v1.db")).toBe(false);
      expect(files.has("/storage/jisho.db.part")).toBe(false);
      expect(files.has("/storage/unrelated.txt")).toBe(true);
    });

    it("leaves a download that is still running alone", async () => {
      // WHY: a first run opens the panel, which starts the download AND activates the extension, whose sweep runs three seconds later. It deleted the file being written, so a new user's first download failed at the end.
      files.set("/storage/jisho.db.1234.part", "downloading");
      written.set("/storage/jisho.db.1234.part", Date.now() - 3000);
      await sweepDictionaryStorage(context);
      expect(files.has("/storage/jisho.db.1234.part")).toBe(true);
    });

    it("is a no-op when the storage directory has nothing of ours", async () => {
      // WHY: on a fresh install (nothing downloaded yet) the sweep must not throw or delete anything.
      files.set("/storage/other.log", "x");
      await sweepDictionaryStorage(context);
      expect(files.has("/storage/other.log")).toBe(true);
    });
  });
});
