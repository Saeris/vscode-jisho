import { describe, expect, it } from "vite-plus/test";
import {
  describeGroup,
  describeGroupHtml,
  auxiliaryAt,
  groupSegments,
  japaneseRunAt,
  stripRuby,
  toStrippedIndex,
  wordAt,
  wordsOfRun,
  type PosSegment
} from "../hover";
import { japaneseRuns } from "../../shared/japanese";

describe("japaneseRunAt", () => {
  it("finds the contiguous Japanese run around the cursor in mixed text", () => {
    // WHY: hovers fire on every mouse pause in any file — the run finder is the cheap gate that
    // keeps English text from ever reaching the tokenizer or the database.
    const line = "I ate 食べました yesterday";
    expect(japaneseRunAt(line, 8)).toEqual({ text: "食べました", start: 6 });
    expect(japaneseRunAt(line, 2)).toBeNull();
    expect(japaneseRunAt(line, 20)).toBeNull();
  });

  it("counts a cursor just past the run's last character as inside it", () => {
    // WHY: hovering the tail edge of a word is common; treating it as a miss makes the hover
    // flicker at word boundaries.
    const line = "食べる!";
    expect(japaneseRunAt(line, 3)).toEqual({ text: "食べる", start: 0 });
  });

  it("keeps ー and 々 inside runs", () => {
    // WHY: these aren't kana but occur mid-word (コーヒー, 人々) — splitting on them would hover
    // half a word.
    expect(japaneseRunAt("コーヒーを飲む", 2)).toEqual({
      text: "コーヒーを飲む",
      start: 0
    });
    expect(japaneseRunAt("人々が", 1)).toEqual({ text: "人々が", start: 0 });
  });
});

describe("wordAt", () => {
  const segments = [
    { surface: "日本語", lemma: "日本語" },
    { surface: "を", lemma: "を" },
    { surface: "食べました", lemma: "食べる" }
  ];

  it("picks the segment the cursor offset falls in, with its start offset", () => {
    // WHY: the hover must describe the word UNDER the cursor, not the first word of the run —
    // and the start offset is what highlights the right span in the editor.
    expect(wordAt(segments, 0)).toEqual({ segment: segments[0], start: 0 });
    expect(wordAt(segments, 3)).toEqual({ segment: segments[1], start: 3 });
    expect(wordAt(segments, 5)).toEqual({ segment: segments[2], start: 4 });
    expect(wordAt(segments, 99)).toBeNull();
  });
});

describe("stripRuby", () => {
  it("passes plain lines through with identity mapping", () => {
    const s = stripRuby("I ate 食べました", "drop");
    expect(s.text).toBe("I ate 食べました");
    expect(s.starts[6]).toBe(6);
    expect(s.ends[6]).toBe(7);
  });

  it("reduces mirrordown ruby to its base text so the run stays whole", () => {
    // WHY (user's sample docs): {食|た}べました must hover as 食べました — the braces otherwise
    // split the Japanese run and the hover sees fragments by construction.
    const s = stripRuby("{食|た}べました。", "drop");
    expect(s.text).toBe("食べました。");
  });

  it("widens group-edge spans so highlights cover the whole {…|…} construct", () => {
    const line = "{食|た}べる";
    const s = stripRuby(line, "drop");
    // 食 is stripped char 0: its unit starts at "{" and ends after "}".
    expect(s.starts[0]).toBe(0);
    expect(s.ends[0]).toBe("{食|た}".length);
    // べ follows the group, mapped 1:1.
    expect(s.starts[1]).toBe("{食|た}".length);
  });

  it("maps cursors on the reading or braces into the base character", () => {
    // WHY: hovering the annotation half of {漢字|かんじ} should describe 漢字, not miss.
    const s = stripRuby("{漢字|かんじ}を書く", "drop");
    const onReading = toStrippedIndex(s, "{漢字|か".length);
    expect(s.text[onReading]).toBe("字");
  });

  it("keeps a Japanese run whole across inline markdown emphasis", () => {
    // WHY (user report — "gaps in coverage"): markdown emphasis interleaved with Japanese used to
    // fragment a run. 彼に*遅れない*ように is ONE Japanese sentence a reader wants hovered as a unit,
    // but the * markers split it into 彼に / 遅れない / ように. Stripping the markers reunites it.
    const s = stripRuby("彼に*遅れない*ように", "drop");
    expect(s.text).toBe("彼に遅れないように");
    // Bold, code, and highlight markers too — all fragment the same way.
    expect(stripRuby("**強調**です", "drop").text).toBe("強調です");
    expect(stripRuby("コード`変数`だ", "drop").text).toBe("コード変数だ");
    expect(stripRuby("==状況説明==", "drop").text).toBe("状況説明");
  });

  it("still maps back to the original line through stripped emphasis", () => {
    // The index map must survive the stripping, or a highlight would land on the wrong span. Every
    // stripped char points at a real, in-bounds slice of the ORIGINAL line.
    const line = "彼に*遅れない*ように";
    const s = stripRuby(line, "drop");
    for (let i = 0; i < s.text.length; i++) {
      expect(s.starts[i]).toBeGreaterThanOrEqual(0);
      expect(s.ends[i]).toBeLessThanOrEqual(line.length);
      expect(s.starts[i]).toBeLessThan(s.ends[i]);
    }
    // 遅 is at original index 3 (past 彼 に *), so hovering there resolves it.
    const at = toStrippedIndex(s, 3);
    expect(s.text[at]).toBe("遅");
  });

  it("handles an escaped pipe inside a ruby group (mirrordown \\|)", () => {
    // WHY (user's real docs): mirrordown escapes a literal pipe as \|. An escaped pipe in the base
    // must not be read as the base/reading separator, and it is unescaped in the output.
    expect(stripRuby(String.raw`{漢字|かん\|じ}`, "drop").text).toBe("漢字");
    expect(stripRuby(String.raw`{バー\|線|ばーせん}`, "drop").text).toBe(
      "バー|線"
    );
  });
});

describe("groupSegments", () => {
  it("attaches auxiliaries to the verb so a conjugation is one unit", () => {
    // WHY (user report): hovering たく in 食べたくなかった described たい — the fragment under the
    // cursor — instead of the word. Grouped, any offset in the conjugation resolves 食べる.
    const groups = groupSegments([
      { surface: "食べ", lemma: "食べる", pos: "verb" },
      { surface: "たく", lemma: "たい", pos: "auxiliary" },
      { surface: "なかっ", lemma: "ない", pos: "auxiliary" },
      { surface: "た", lemma: "た", pos: "auxiliary" }
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].surface).toBe("食べたくなかった");
    expect(groups[0].lemma).toBe("食べる");
    expect(groups[0].parts.map((p) => p.surface)).toEqual([
      "食べ",
      "たく",
      "なかっ",
      "た"
    ]);
  });

  it("attaches a verb's て but keeps case particles separate", () => {
    const groups = groupSegments([
      { surface: "写真", lemma: "写真", pos: "noun" },
      { surface: "を", lemma: "を", pos: "particle" },
      { surface: "見せ", lemma: "見せる", pos: "verb" },
      { surface: "て", lemma: "て", pos: "particle" }
    ]);
    expect(groups.map((g) => ({ surface: g.surface, lemma: g.lemma }))).toEqual(
      [
        { surface: "写真", lemma: "写真" },
        { surface: "を", lemma: "を" },
        { surface: "見せて", lemma: "見せる" }
      ]
    );
  });
});

describe("wordsOfRun", () => {
  const kare: PosSegment[] = [
    { surface: "かれ", lemma: "かれる", pos: "verb" },
    { surface: "は", lemma: "は", pos: "particle" }
  ];

  it("takes a verb stem before は as the noun it must be, in a run with no kanji", async () => {
    // WHY: without kanji the tokenizer reads 彼 as the stem of 枯れる, and the hover said "to wither" for "he".
    const [word] = await wordsOfRun("かれは", async () => kare);
    expect(word).toMatchObject({ lemma: "かれ", parts: [{ pos: "noun" }] });
  });

  it("keeps a conjugated verb a verb", async () => {
    // WHY: たべたのは has a verb before a particle too, but its auxiliary shows that it is one. よめよ is an imperative, which is a bare stem that よ can follow.
    const taberu: PosSegment[] = [
      { surface: "たべ", lemma: "たべる", pos: "verb" },
      { surface: "た", lemma: "た", pos: "auxiliary" },
      { surface: "の", lemma: "の", pos: "particle" }
    ];
    const yome: PosSegment[] = [
      { surface: "よめ", lemma: "よむ", pos: "verb" },
      { surface: "よ", lemma: "よ", pos: "particle" }
    ];
    expect((await wordsOfRun("たべたの", async () => taberu))[0].lemma).toBe(
      "たべる"
    );
    expect((await wordsOfRun("よめよ", async () => yome))[0].lemma).toBe(
      "よむ"
    );
  });
});

describe("describeGroup", () => {
  it("reads a conjugation chain back as base + labelled auxiliaries", () => {
    // WHY (user request): the hover should say what the DETECTED form means in context, not just
    // define the base word — 食べたくなかった carries desire+negation+past on top of 食べる.
    const [group] = groupSegments([
      { surface: "食べ", lemma: "食べる", pos: "verb" },
      { surface: "たく", lemma: "たい", pos: "auxiliary" },
      { surface: "なかっ", lemma: "ない", pos: "auxiliary" },
      { surface: "た", lemma: "た", pos: "auxiliary" }
    ]);
    expect(describeGroup(group)).toBe(
      "食べたくなかった = 食べる + 〜たい (want to) + 〜ない (negation) + 〜た (past)"
    );
  });

  it("labels unknown auxiliaries with their lemma alone, and bare words with nothing", () => {
    // WHY: a wrong grammar label is worse than none; a plain word has nothing to explain.
    const [group] = groupSegments([
      { surface: "行っ", lemma: "行く", pos: "verb" },
      { surface: "けれ", lemma: "けり", pos: "auxiliary" }
    ]);
    expect(describeGroup(group)).toBe("行っけれ = 行く + 〜けり");
    const [bare] = groupSegments([
      { surface: "写真", lemma: "写真", pos: "noun" }
    ]);
    expect(describeGroup(bare)).toBeNull();
  });
});

describe("describeGroupHtml", () => {
  it("wraps each known auxiliary in an <ins title> tag instead of a parenthetical", () => {
    // The gloss ("want to") moves from an inline "(…)" into the tooltip, so the breakdown line
    // stays compact — the meaning is one hover away rather than crowding the text.
    const [group] = groupSegments([
      { surface: "食べ", lemma: "食べる", pos: "verb" },
      { surface: "たく", lemma: "たい", pos: "auxiliary" },
      { surface: "た", lemma: "た", pos: "auxiliary" }
    ]);
    expect(describeGroupHtml(group)).toBe(
      '食べたくた = 食べる + <ins title="want to">〜たい</ins> + <ins title="past">〜た</ins>'
    );
  });

  it("leaves an unknown auxiliary as plain text, and a bare word as null", () => {
    // No gloss to put in a title → no tag; a plain word has nothing to break down.
    const [group] = groupSegments([
      { surface: "行っ", lemma: "行く", pos: "verb" },
      { surface: "けれ", lemma: "けり", pos: "auxiliary" }
    ]);
    expect(describeGroupHtml(group)).toBe("行っけれ = 行く + 〜けり");
    const [bare] = groupSegments([{ surface: "本", lemma: "本", pos: "noun" }]);
    expect(describeGroupHtml(bare)).toBeNull();
  });
});

describe("groupSegments with pre-folded segments", () => {
  it("carries the tokenizer's folded morphemes into the group parts", () => {
    // WHY: the real tokenizer already merges 食べたくなかった into ONE segment (lemma 食べる) and
    // records the raw morphemes in `parts` — the breakdown must read those, not re-tokenize.
    const [group] = groupSegments([
      {
        surface: "食べたくなかった",
        lemma: "食べる",
        pos: "verb",
        parts: [
          { surface: "食べ", lemma: "食べる", pos: "verb" },
          { surface: "たく", lemma: "たい", pos: "auxiliary" },
          { surface: "なかっ", lemma: "ない", pos: "auxiliary" },
          { surface: "た", lemma: "た", pos: "auxiliary" }
        ]
      }
    ]);
    expect(describeGroup(group)).toBe(
      "食べたくなかった = 食べる + 〜たい (want to) + 〜ない (negation) + 〜た (past)"
    );
  });
});

describe("japaneseRuns", () => {
  it("finds every Japanese run in a mixed line, in order with offsets", () => {
    // WHY: the semantic-highlighting walk — miss a run and its words silently stay uncolored.
    expect(japaneseRuns("I ate 食べました and 寿司 today")).toEqual([
      { text: "食べました", start: 6 },
      { text: "寿司", start: 16 }
    ]);
    expect(japaneseRuns("no japanese here")).toEqual([]);
  });
});

describe("auxiliaryAt", () => {
  // 食べたくなかった at offset 0: 食べ(0-1) たく(2-3) なかっ(4-6) た(7)
  const group = groupSegments([
    { surface: "食べ", lemma: "食べる", pos: "verb" },
    { surface: "たく", lemma: "たい", pos: "auxiliary" },
    { surface: "なかっ", lemma: "ない", pos: "auxiliary" },
    { surface: "た", lemma: "た", pos: "auxiliary" }
  ])[0];

  it("names the auxiliary the cursor is actually on", () => {
    // The point of the whole feature: a conjugation is ONE hover target, but the cursor still sits
    // on one piece of it, and which piece decides whether the reader is told about 〜たい (want to)
    // or 〜た (past). Getting this wrong explains the wrong grammar with total confidence.
    expect(auxiliaryAt(group, 0, 2)).toBe("たい");
    expect(auxiliaryAt(group, 0, 4)).toBe("ない");
    expect(auxiliaryAt(group, 0, 7)).toBe("た");
  });

  it("says nothing for the content word itself", () => {
    // Hovering 食べ should surface the dictionary entry for 食べる, not a grammar note. Returning a
    // lemma here would append an auxiliary explanation to a plain verb lookup.
    expect(auxiliaryAt(group, 0, 0)).toBeNull();
    expect(auxiliaryAt(group, 0, 1)).toBeNull();
  });

  it("respects where the group starts in the line", () => {
    // Groups rarely start at column 0. If the offset math ignored the group's own start, every
    // hover past the first word would read the wrong morpheme — off-by-N rather than off-by-one,
    // so it would look plausible instead of obviously broken.
    expect(auxiliaryAt(group, 10, 12)).toBe("たい");
    expect(auxiliaryAt(group, 10, 10)).toBeNull();
  });

  it("returns null when the cursor is outside the group", () => {
    expect(auxiliaryAt(group, 0, 99)).toBeNull();
  });
});
