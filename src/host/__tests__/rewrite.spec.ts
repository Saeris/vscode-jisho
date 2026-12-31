import { describe, expect, it } from "vite-plus/test";
import { addFurigana } from "../furigana";
import { addSpacing } from "../spacing";

// Real tokenizer, like the specs of the two commands.

describe("rewriting a Markdown document", () => {
  it("leaves addresses and code alone", async () => {
    // WHY: the command is run on whole notes. An annotated link target is a broken link, and an annotated string in a code sample is a different program.
    const line =
      "[写真](写真.md) と `写真を見る` と https://ja.wikipedia.org/wiki/写真 と <img alt='写真'>";
    await expect(addFurigana(line)).resolves.toBe(
      line.replace("[写真]", "[{写真|しゃしん}]")
    );
    const spaced = "[写真を見る](写真を見る.md)";
    await expect(addSpacing(spaced)).resolves.toBe(
      "[写真 を 見る](写真を見る.md)"
    );
    const definition = "[1]: 写真.md";
    await expect(addFurigana(definition)).resolves.toBe(definition);
  });

  it("leaves front matter and code fences alone", async () => {
    // WHY: `title: {写真|しゃしん}` is not valid YAML, so the note stopped building.
    const text = [
      "---",
      "title: 写真",
      "---",
      "写真",
      "```js",
      "写真",
      "~~~",
      "```",
      "写真"
    ];
    const annotated = [...text];
    annotated[3] = "{写真|しゃしん}";
    annotated[8] = "{写真|しゃしん}";
    await expect(addFurigana(text.join("\r\n"))).resolves.toBe(
      annotated.join("\r\n")
    );
  });

  it("still annotates after a horizontal rule", async () => {
    // WHY: `---` opens front matter only when keys follow it. Read as front matter, a rule would silence the command for the text below.
    await expect(addFurigana("---\n写真\n---")).resolves.toBe(
      "---\n{写真|しゃしん}\n---"
    );
  });
});
