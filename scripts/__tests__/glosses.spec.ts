import { describe, expect, it } from "vite-plus/test";
import { glossVariants, withoutNotes, wordsOf } from "../glosses";

describe("the search terms of a gloss", () => {
  it("removes notes that hold other notes", () => {
    // WHY: 犬's gloss is "dog (Canis (lupus) familiaris)". Half of it stayed, so 犬 was no exact match for "dog" and came below words that only mention one.
    expect(withoutNotes("dog (Canis (lupus) familiaris)")).toBe("dog");
    expect(withoutNotes("water (esp. cool or cold)")).toBe("water");
  });

  it("finds a word with marks by the letters people type", () => {
    // WHY: a word was cut at every letter outside a–z, so "Tōhoku" was indexed as "hoku" and "café" as "caf". Nobody types either.
    expect([...wordsOf("Tōhoku café")]).toEqual([
      "tōhoku",
      "café",
      "tohoku",
      "cafe"
    ]);
    expect(glossVariants("café (esp. small)")).toEqual([
      "café",
      "cafe (esp. small)",
      "cafe"
    ]);
  });

  it("adds nothing for a plain gloss", () => {
    // WHY: there are half a million glosses. A second row for each would double the index.
    expect(glossVariants("to eat")).toEqual([]);
    expect([...wordsOf("to eat 食")]).toEqual(["to", "eat"]);
  });
});
