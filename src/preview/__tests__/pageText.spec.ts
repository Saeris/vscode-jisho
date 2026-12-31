import { afterEach, describe, expect, it } from "vite-plus/test";
import type { PreviewHovers } from "../../shared/previewHovers";
import { hoverAt } from "../pageText";

/** The first text node holding `text`, and where it starts there. */
const find = (text: string): [Text, number] => {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node instanceof Text && node.data.includes(text)) {
      return [node, node.data.indexOf(text)];
    }
  }
  throw new Error(`"${text}" is not on the page`);
};

const hovers: PreviewHovers = {
  cards: ["eat", "polite"],
  runs: { 食べます: [[0, 4, 0], [0, 4, 0], [0, 4, 1], null] }
};

describe("hoverAt", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("finds a word that markup divides, and marks only the word", () => {
    // WHY: ruby and emphasis split the text nodes. The host sees one run, so the page has to as well, and the reading above it is not part of the word.
    document.body.innerHTML =
      "<p>I <ruby>食<rt>た</rt></ruby>べ<em>ます</em>.</p>";
    const hover = hoverAt(...find("食"), hovers);
    expect(hover?.html).toBe("eat");
    expect(hover?.ranges.map(String)).toEqual(["食", "べ", "ます"]);
  });

  it("answers for the character, not only for the word", () => {
    // WHY: ます has its own grammar note, as in the editor.
    document.body.innerHTML = "<p>食べます</p>";
    const [node] = find("食べます");
    expect(hoverAt(node, 2, hovers)?.html).toBe("polite");
    expect(hoverAt(node, 3, hovers)).toBeNull();
  });

  it("keeps a list item apart from the list inside it", () => {
    // WHY: the two texts touch in the DOM, and joined they would be a run the host never looked up.
    document.body.innerHTML = "<ul><li>食べます<ul><li>猫</li></ul></li></ul>";
    expect(hoverAt(...find("食べます"), hovers)?.html).toBe("eat");
  });

  it("has nothing to say about a word it was not given", () => {
    // WHY: a page is shown before its lookups finish, and a name like `constructor` must not be found on the object's prototype.
    document.body.innerHTML = "<p>猫 constructor</p>";
    expect(hoverAt(...find("猫"), hovers)).toBeNull();
  });
});
