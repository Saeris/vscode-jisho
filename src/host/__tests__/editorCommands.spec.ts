import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

/**
 * Rewriting the editor's text (spacing, furigana) when the text changes under the rewrite.
 *
 * The transform awaits the tokenizer, so the document can change while it runs. VS Code then
 * refuses the edit, and the command used to do nothing and say nothing (audit I-12).
 */

const warnings: string[] = [];
const editors = vi.hoisted(() => ({ active: undefined as unknown }));

vi.mock("vscode", () => ({
  window: {
    get activeTextEditor() {
      return editors.active;
    },
    showWarningMessage: async (message: string) => {
      warnings.push(message);
      return undefined;
    }
  },
  Range: class {
    constructor(
      readonly startLine: number,
      readonly startCol: number,
      readonly endLine: number,
      readonly endCol: number
    ) {}
  }
}));
vi.mock(import("../tokenizer"), () => ({ segment: async () => [] }));

const { transformEditorText } = await import("../editorCommands");

/** A one-line document whose text — and version — a test can change mid-transform. */
const fakeEditor = (
  text: string,
  { refuses = false }: { refuses?: boolean } = {}
): {
  document: { text: string; version: number };
  applied: string[];
  type: (next: string) => void;
} => {
  const document = {
    text,
    version: 1,
    lineCount: 1,
    lineAt: () => ({ text: document.text }),
    getText: () => document.text
  };
  const applied: string[] = [];
  editors.active = {
    document,
    selections: [{ isEmpty: true }],
    edit: async (
      build: (edit: { replace: (range: unknown, text: string) => void }) => void
    ) => {
      if (refuses) return false;
      build({
        replace: (_range, next) => {
          applied.push(next);
          document.text = next;
          document.version++;
        }
      });
      return true;
    }
  };
  return {
    document,
    applied,
    type: (next) => {
      document.text = next;
      document.version++;
    }
  };
};

/** A transform whose result shows which text it was given. */
const mark = async (text: string): Promise<string> => `[${text}]`;

/** An editor over several lines, with the given selections as [line, character] pairs. */
const selecting = (
  lines: string[],
  selections: [[number, number], [number, number]][]
): string[] => {
  const replaced: string[] = [];
  editors.active = {
    document: {
      version: 1,
      lineCount: lines.length,
      lineAt: (line: number) => ({ text: lines[line] }),
      getText: (range: { startLine: number; endLine: number }) =>
        lines.slice(range.startLine, range.endLine + 1).join("\n")
    },
    selections: selections.map(([start, end]) => ({
      isEmpty: start.join(",") === end.join(","),
      start: { line: start[0], character: start[1] },
      end: { line: end[0], character: end[1] }
    })),
    edit: async (
      build: (edit: { replace: (range: unknown, text: string) => void }) => void
    ) => {
      build({ replace: (_range, next) => replaced.push(next) });
      return true;
    }
  };
  return replaced;
};

describe("choosing what to rewrite", () => {
  const lines = ["一", "二", "三", "四"];
  it("leaves out the line after a whole-line selection", async () => {
    // WHY: selecting line 1 by its number, or with Shift+Down, ends the selection at the start of line 2. That line was rewritten too, though nothing on it was highlighted.
    const replaced = selecting(lines, [
      [
        [0, 0],
        [1, 0]
      ]
    ]);
    await transformEditorText(mark);
    expect(replaced).toEqual(["[一]"]);
  });

  it("rewrites every selection, and nothing else", async () => {
    // WHY: only the first cursor was read. When that one was empty, the whole document was rewritten.
    const replaced = selecting(lines, [
      [
        [2, 1],
        [2, 1]
      ],
      [
        [3, 0],
        [3, 1]
      ],
      [
        [0, 0],
        [0, 1]
      ]
    ]);
    await transformEditorText(mark);
    expect(replaced).toEqual(["[一]", "[四]"]);
  });

  it("edits a line with two selections once", async () => {
    // WHY: VS Code refuses overlapping edits, and the whole command with them.
    const replaced = selecting(
      ["本を読む", "二"],
      [
        [
          [0, 0],
          [0, 1]
        ],
        [
          [0, 2],
          [0, 4]
        ]
      ]
    );
    await transformEditorText(mark);
    expect(replaced).toEqual(["[本を読む]"]);
  });
});

describe("rewriting the editor's text", () => {
  beforeEach(() => {
    warnings.length = 0;
  });

  it("rewrites the text it read", async () => {
    // WHY: the ordinary case must stay one transform and one edit.
    const editor = fakeEditor("猫");
    await transformEditorText(async (text) => `[${text}]`);
    expect(editor.applied).toEqual(["[猫]"]);
    expect(warnings).toEqual([]);
  });

  it("redoes the rewrite on the new text when the text changed meanwhile", async () => {
    // WHY: an edit built from the old text would be refused — or worse, if it were not, overwrite
    // what was typed. Redone on the current text, the command still does what was asked.
    const editor = fakeEditor("猫");
    let calls = 0;
    await transformEditorText(async (text) => {
      calls++;
      if (calls === 1) editor.type("猫が");
      return `[${text}]`;
    });
    expect(editor.applied).toEqual(["[猫が]"]);
    expect(warnings).toEqual([]);
  });

  it("says so when the text keeps changing", async () => {
    // WHY: silence was the bug. A command that changes nothing must say why.
    const editor = fakeEditor("猫");
    await transformEditorText(async (text) => {
      editor.type(`${text}が`);
      return `[${text}]`;
    });
    expect(editor.applied).toEqual([]);
    expect(warnings).toHaveLength(1);
  });

  it("says so when VS Code refuses the edit", async () => {
    // WHY: `edit` answers false without throwing, and that answer used to be thrown away.
    const editor = fakeEditor("猫", { refuses: true });
    await transformEditorText(async (text) => `[${text}]`);
    expect(editor.applied).toEqual([]);
    expect(warnings).toHaveLength(1);
  });
});
