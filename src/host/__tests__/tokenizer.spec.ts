import { describe, expect, it } from "vite-plus/test";
import { contentSegmentCount, segment } from "../tokenizer";

const surfacesOf = async (text: string): Promise<string[]> =>
  (await segment(text)).map((s) => s.surface);

const readingOf = async (text: string): Promise<string> =>
  (await segment(text)).map((s) => s.reading).join("");

// These run against the real Lindera WASM (loaded synchronously at require in the node env).
describe("tokenizer.segment", () => {
  it("segments a multi-word sentence into content units and particles", async () => {
    // WHY: this is the headline feature — 日本語を勉強します must break into the searchable
    // content words (日本語, 勉強する) plus the particle を, so the breakdown bar can offer each.
    const segments = await segment("日本語を勉強します");
    const surfaces = segments.map((s) => s.surface);
    expect(surfaces).toContain("日本語");
    expect(surfaces).toContain("を");
    // 勉強 + します coalesces into one verb segment (サ変 compound).
    const benkyou = segments.find((s) => s.surface.startsWith("勉強"));
    expect(benkyou?.lemma).toBe("勉強");
    expect(benkyou?.pos).toBe("verb");
    const wo = segments.find((s) => s.surface === "を");
    expect(wo?.pos).toBe("particle");
  });

  it("coalesces verb + auxiliary chains and exposes the dictionary form", async () => {
    // WHY: a segment's lemma is what tapping it searches; conjugation must resolve to the base
    // form. 食べました → one 食べる verb segment (not 食べ + まし + た).
    const segments = await segment("食べました");
    expect(segments).toHaveLength(1);
    expect(segments[0].lemma).toBe("食べる");
    expect(segments[0].pos).toBe("verb");
  });

  it("resolves adjective inflections to their dictionary form", async () => {
    const segments = await segment("たかくない");
    const adj = segments.find((s) => s.pos === "adjective");
    expect(adj?.lemma).toBe("たかい");
  });

  it("keeps 時, こと and the like apart from the clause before them", async () => {
    // WHY: 帰る時 was one word, "to return", for the hover, the breakdown and Add Spacing.
    await expect(surfacesOf("帰る時")).resolves.toEqual(["帰る", "時"]);
    await expect(surfacesOf("食べることが好き")).resolves.toEqual([
      "食べる",
      "こと",
      "が",
      "好き"
    ]);
    await expect(surfacesOf("食べるんです")).resolves.toEqual(["食べるんです"]);
  });

  it("does not make a verb of the noun of time before する", async () => {
    // WHY: 昨日した is not a verb 昨日する, and した was hidden inside it.
    const [when, did] = await segment("昨日した");
    expect(when).toMatchObject({ surface: "昨日", pos: "noun" });
    expect(did).toMatchObject({ lemma: "する", pos: "verb" });
  });

  it("counts only content segments for the breakdown decision", async () => {
    // WHY: a single word (or word + particle) shouldn't trigger a breakdown UI; only genuinely
    // multi-content-word queries should.
    expect(contentSegmentCount(await segment("食べる"))).toBe(1);
    expect(
      contentSegmentCount(await segment("日本語を勉強します"))
    ).toBeGreaterThan(1);
  });

  it("does not join する to the punctuation before it", async () => {
    // WHY: すると after a full stop became one unit with it, 。する, so the hover on すると explained a full stop.
    const surfaces = (await segment("黙っていた。すると、怒りだした。")).map(
      (s) => s.surface
    );
    expect(surfaces.filter((s) => s.length > 1 && s.includes("。"))).toEqual(
      []
    );
  });

  it("reads common words the usual way", async () => {
    // WHY: Lindera 5 took the last of two equally likely readings, so Add Furigana wrote すけよう over 助けよう and せわしい over 忙しい.
    await expect(readingOf("助けよう")).resolves.toBe("タスケヨウ");
    await expect(readingOf("忙しければ")).resolves.toBe("イソガシケレバ");
  });
});
