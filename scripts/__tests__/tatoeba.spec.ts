import { describe, expect, it } from "vite-plus/test";
import { entriesOf, parseBLine, type EntryIndex } from "../tatoeba";

const particle = { id: "2028920", writtenInKana: true };
const leaf = { id: "1546880", writtenInKana: false };
const twenty = { id: "1462720", writtenInKana: false };
const index: EntryIndex<{ id: string; writtenInKana: boolean }> = {
  byId: new Map([particle, leaf, twenty].map((e) => [e.id, e])),
  byKanjiReading: new Map([["二十歳\tはたち", [twenty]]]),
  byKanji: new Map([["葉", [leaf]]]),
  byReading: new Map([["は", [particle, leaf]]])
};
const entries = (bline: string): string[] =>
  parseBLine(bline).flatMap((t) => entriesOf(t, index).map((e) => e.id));

describe("the words a Tatoeba sentence is an example of", () => {
  it("reads every part of a token", () => {
    expect(parseBLine("は(#2028920)[02] 二十歳(はたち){二十歳}~ 葉")).toEqual([
      { headword: "は", id: "2028920", reading: undefined, sense: 2 },
      {
        headword: "二十歳",
        id: undefined,
        reading: "はたち",
        sense: undefined
      },
      { headword: "葉", id: undefined, reading: undefined, sense: undefined }
    ]);
  });

  it("uses the entry a token names", () => {
    // WHY: 73,667 tokens name their entry. The id was read as a pronunciation, matched nothing, and the sentence went to every entry with the same sound: "More examples" for 葉 (leaf) was full of the particle は.
    expect(entries("は(#2028920)")).toEqual(["2028920"]);
  });

  it("gives nothing for an entry this build does not have", () => {
    // WHY: the common dictionary leaves entries out, and falling back to the sound brings the wrong ones in again.
    expect(entries("は(#9999999)")).toEqual([]);
  });

  it("takes a kana headword only as a word written in kana", () => {
    // WHY: the index writes a word the way the sentence does. は alone is never the leaf.
    expect(entries("は")).toEqual(["2028920"]);
    expect(entries("葉 二十歳(はたち)")).toEqual(["1546880", "1462720"]);
  });
});
