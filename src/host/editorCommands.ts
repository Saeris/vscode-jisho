/**
 * The editor-side commands: resolving what word the cursor is on, and rewriting a selection.
 *
 * Kept out of extension.ts because "the word here" has to mean the same thing whether you hover it
 * or right-click it — `targetWord` routes through the hover's own `resolveWord` for exactly that
 * reason, and putting it beside the hover machinery makes the shared dependency visible.
 */
import * as vscode from "vscode";
import {
  compoundsOf,
  japaneseRunAt,
  resolveWord,
  stripRuby,
  toStrippedIndex,
  wordsOfRun
} from "./hover";
import { segment } from "./tokenizer";

/**
 * The word the command should act on: the selection when there is one, otherwise the word under
 * the cursor — resolved through the same machinery as the hover, so "the word here" means the
 * same thing whether you hover it or right-click it. Returns the surface as written (speaking a
 * lemma would say a form the user didn't write) with the dictionary form alongside.
 */
export const targetWord = async (): Promise<
  { surface: string; lookup: string } | undefined
> => {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return undefined;
  const selected = editor.document.getText(editor.selection).trim();
  if (selected !== "") return { surface: selected, lookup: selected };

  const position = editor.selection.active;
  const stripped = stripRuby(
    editor.document.lineAt(position.line).text,
    "drop"
  );
  const cursor = toStrippedIndex(stripped, position.character);
  const run = japaneseRunAt(stripped.text, cursor);
  if (run === null) return undefined;
  const groups = await wordsOfRun(run.text, segment);
  const { surface, lookup, group } = resolveWord(run, groups, cursor);
  const [compound = lookup] = group === undefined ? [] : compoundsOf(group);
  return { surface, lookup: compound };
};

/** One stretch of the document and what replaces it. */
interface Replacement {
  range: vscode.Range;
  text: string;
}

/** Make the replacements as one edit. False when VS Code refuses — a newer version, or a closed editor. */
const applied = async (
  editor: vscode.TextEditor,
  replacements: readonly Replacement[]
): Promise<boolean> => {
  try {
    return await editor.edit((edit) => {
      for (const { range, text } of replacements) edit.replace(range, text);
    });
  } catch {
    // `edit` throws, rather than answering false, on an editor that has been closed.
    return false;
  }
};

/** The lines a command works on, first to last: those of every selection, or of the whole document when nothing is selected. */
const targetLines = ({
  document,
  selections
}: vscode.TextEditor): Array<[number, number]> => {
  const selected = selections.filter((s) => !s.isEmpty);
  if (selected.length === 0) return [[0, document.lineCount - 1]];
  const lines = selected
    .map(({ start, end }): [number, number] => [
      start.line,
      // A selection of whole lines ends at the start of the NEXT one, which is not part of it.
      end.character === 0 && end.line > start.line ? end.line - 1 : end.line
    ])
    .toSorted(([a], [b]) => a - b);
  // Two selections on one line must not become two edits of it, which VS Code refuses.
  const merged: Array<[number, number]> = [];
  for (const [first, last] of lines) {
    const previous = merged.at(-1);
    if (previous !== undefined && first <= previous[1]) {
      previous[1] = Math.max(previous[1], last);
    } else merged.push([first, last]);
  }
  return merged;
};

/**
 * Apply a text transform to the selections (expanded to whole lines, so a partial-line selection
 * can't cut a word) or, with no selection, the whole document.
 */
export const transformEditorText = async (
  transform: (text: string) => Promise<string>
): Promise<void> => {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return;
  // Twice at most: once on the text as it was, and once more on the text as it is now if that
  // changed while the transform ran.
  for (let attempt = 0; attempt < 2; attempt++) {
    const { document } = editor;
    const version = document.version;
    const replacements = await Promise.all(
      targetLines(editor).map(async ([first, last]): Promise<Replacement> => {
        const range = new vscode.Range(
          first,
          0,
          last,
          document.lineAt(last).text.length
        );
        return { range, text: await transform(document.getText(range)) };
      })
    );
    // The transform awaits the tokenizer, so the document can change under it — typing, a
    // formatter, another extension. VS Code then rejects the edit, and that rejection used to be
    // ignored: the command did nothing and said nothing (audit I-12). Redo it on the current text.
    if (document.version !== version) continue;
    if (await applied(editor, replacements)) return;
  }
  void vscode.window.showWarningMessage(
    "Jisho: the text changed while it was being rewritten, so it was left as it is. Try the command again."
  );
};
