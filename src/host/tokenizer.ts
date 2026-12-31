/**
 * Japanese morphological analysis via Lindera (Vibrato/MeCab-quality). Wraps the `lindera`
 * NAPI binding behind a small typed service. Lazy-initialized via a dynamic `import()`: the native
 * addon load + IPADIC dictionary read (~9ms + ~39ms, measured below) are paid on the first Japanese
 * query, never at activation.
 *
 * This used to import a local `vendor/lindera` shim, because the published package shipped
 * without the napi-generated entry point that resolves its per-platform `.node` (docs/specs/14).
 * Fixed upstream in 5.0.0, whose own loader covers more targets than ours did (musl, universal
 * darwin), so the shim is gone and this imports the package directly.
 *
 * We own this integration layer (POS normalization, サ変-compound coalescing, the Segment DTO); the
 * lattice algorithm itself is Lindera's. The IPADIC dictionary is NOT embedded (unlike the old WASM
 * package) — it's a compiled directory shipped in `assets/lindera-ipadic/` and loaded by path, so
 * `configureTokenizer(dictPath)` must run once (from activation) before the first `segment()`.
 * A `lindera` token's fields are getters and its IPADIC features are a positional `details`
 * array (see `lindera.d.ts`), not the flat fields the old WASM binding exposed.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Tokenizer as LinderaTokenizer } from "lindera";
import type { PartOfSpeech, SegmentDto } from "../shared/messages";
import { lazy } from "../shared/lazy.ts";

/** A built tokenizer instance (the class is a value; this is its instance type). */
type Tokenizer = InstanceType<typeof LinderaTokenizer>;

/**
 * Map IPADIC's Japanese part-of-speech tags to the enum the UI colours.
 *
 * Three tags are folded into the category they grammatically belong to rather than left
 * uncoloured. An uncoloured word is not neutral, it is AMBIGUOUS: several palette colours
 * desaturate toward grey under dichromacy, so "no category" becomes confusable with "some
 * category" (docs/pos-palette-research.md §1.5). Only 記号 (punctuation) stays uncoloured — its
 * glyph shape disambiguates it independently.
 *
 *   接頭詞 (お, 大, 新, 第) → noun. Bound morpheme; it never stands alone, so colouring it as its
 *     host makes お話 read as one unit, which is what it grammatically is.
 *   接続詞 (しかし, だから) → particle. Joins clauses — structural, exactly what particles do.
 *   感動詞 / フィラー (もしもし, ああ, えと) → utterance. Verified over 25,000 sentences: these are
 *     sentence-initial 38.0% of the time against particles' 0.0%, so they frame at a different
 *     scale but belong to the same "divides and frames" cluster.
 */
const POS_MAP: Record<string, PartOfSpeech | undefined> = {
  名詞: "noun",
  動詞: "verb",
  形容詞: "adjective",
  副詞: "adverb",
  助詞: "particle",
  助動詞: "auxiliary",
  連体詞: "adnominal",
  感動詞: "utterance",
  フィラー: "utterance",
  接続詞: "particle",
  接頭詞: "noun",
  記号: "other"
};

/**
 * IPADIC subcategories that are their own colour category. Pronouns are filed under 名詞 rather
 * than given a top-level tag, so a map keyed only on the top-level tag structurally cannot express
 * them — yet at 5.06% of tokens they are the 6th most common category overall.
 */
const SUBCATEGORY_POS: Record<string, PartOfSpeech | undefined> = {
  "名詞:代名詞": "pronoun"
};

/** Subcategory wins where one is defined; otherwise the top-level tag; otherwise uncoloured. */
const toPartOfSpeech = (tag: string, subcategory: string): PartOfSpeech =>
  SUBCATEGORY_POS[`${tag}:${subcategory}`] ?? POS_MAP[tag] ?? "other";

let dictPath: string | undefined;

/**
 * Point the tokenizer at the compiled IPADIC dictionary directory (bundled in `assets/lindera-ipadic`).
 * Must be called once from activation before the first `segment()`/`warmTokenizer()`. Idempotent
 * until the tokenizer is built — the path is only read on first construction.
 */
export const configureTokenizer = (compiledDictDir: string): void => {
  dictPath = compiledDictDir;
};

const buildTokenizer = async (): Promise<Tokenizer> => {
  const lindera = await import("lindera");
  // Dev/test fallback: the repo-local compiled dictionary (produced/vendored under assets/).
  const dir = dictPath ?? join(process.cwd(), "assets", "lindera-ipadic");
  const dictionary = lindera.loadDictionary(dir);
  // Layer our slang user-dictionary (colloquial words IPADIC lacks — きもい, うざい, エモい) if it
  // was provisioned next to the compiled dict; degrade gracefully if it isn't present/loadable.
  const csv = join(dir, "slang-userdict.csv");
  let userDict = null;
  if (existsSync(csv)) {
    try {
      userDict = lindera.loadUserDictionary(csv, new lindera.Metadata());
    } catch {
      userDict = null; // slang words just fall back to their shattered segmentation
    }
  }
  // No mode given: the normal one, which keeps compounds whole.
  return new lindera.Tokenizer(dictionary, null, userDict);
};

/**
 * The tokenizer, built on first use. A failed build is forgotten, so the next call tries again: one
 * failure — a dictionary in the wrong format, which is exactly what a Lindera bump causes — used to
 * disable the hover, the colouring, search lemmas and the editor commands until VS Code reloaded
 * (audit SM-5).
 */
const lazyTokenizer = lazy(buildTokenizer, { onFailure: "retry" });

/**
 * Build the tokenizer once and reuse. Reads the dictionary from the path set by
 * `configureTokenizer`; falls back to the repo `assets/` copy so unit tests (which never call
 * `configureTokenizer`) resolve the dev dictionary.
 *
 * The dynamic `import()` is worth less than it looks and is kept for one specific reason. Measured
 * with a probe (no bench reproduces it — benches warm the tokenizer first): importing the package
 * is **9ms** (it loads the native `.node`), while `loadDictionary()` is
 * **39ms** — and that stays lazy either way, because it happens here rather than at module scope.
 * What the dynamic form buys is that `extension.ts` imports THIS module at activation, so a
 * top-level `import "lindera"` would load the addon for every user on every activation,
 * including those who never type Japanese. 9ms unconditionally is a poor trade for syntax.
 *
 * (`import defer` would express this better — static syntax, evaluation on first access — but it is
 * TC39 stage 3 and Node 26 does not support it outside a V8 flag. Revisit when it ships.)
 */
const getTokenizer = async (): Promise<Tokenizer> => lazyTokenizer.get();

/**
 * Start building the tokenizer without waiting for it.
 *
 * `search` awaits the tokenizer BEFORE querying the database (the lemmas refine ranking), so a
 * cold tokenizer delays word results while the names query — which never tokenizes — answers
 * immediately. That asymmetry is visible as names appearing first on the first Japanese search.
 *
 * Measured cold with the native binding (2026-07-29): the build is ~27ms, and a cold `segment()`
 * with no warm-up costs ~24ms — down from ~220ms when the tokenizer was WASM. No bench reproduces
 * these; they come from the startup trace (see `#warmTokenizerOnce` in webviewHost.ts). Warming
 * still makes the tokenizer ready before anyone types. It is fire-and-forget: failures surface on
 * the real call, which has to handle them anyway.
 */
export const warmTokenizer = async (): Promise<void> => {
  try {
    await getTokenizer();
  } catch {
    // Swallowed deliberately: this is speculative work with no caller to report to. A genuine
    // failure re-throws from `segment()` where a user is actually waiting on it.
  }
};

/**
 * Segment Japanese text into meaningful units with part of speech and dictionary form.
 *
 * IPADIC splits サ変 compounds (勉強+する) and verb+auxiliary chains (食べ+まし+た). We coalesce
 * trailing する / auxiliaries / inflectional suffixes into their preceding content word so a
 * "segment" is a searchable unit (勉強する stays one verb segment, not 勉強 + し + ます). The
 * segment's `lemma` is the content word's dictionary form — what a search should look up.
 */
/** One raw morpheme inside a (possibly folded) segment. */
export interface MorphemeDto {
  surface: string;
  lemma: string;
  /** Katakana reading, or "" when the dictionary has none (unknown words, symbols). */
  reading: string;
  pos: PartOfSpeech;
}

/** A segment plus the raw morphemes folded into it — the hover's conjugation breakdown reads
    these; the search/breakdown-bar consumers ignore them. */
export interface DetailedSegment extends SegmentDto {
  parts: MorphemeDto[];
}

// IPADIC feature layout in a `lindera` token's `details` array. `*` marks an absent value.
const IPADIC_POS = 0;
const IPADIC_SUBCATEGORY1 = 1;
const IPADIC_SUBCATEGORY2 = 2;
const IPADIC_BASE_FORM = 6;
const IPADIC_READING = 7;

/** A details entry, or "" when the field is absent ("*") or the index isn't present. `.at()` is
    used deliberately so an out-of-bounds index is typed (and handled) as `undefined`. */
const feature = (details: readonly string[], index: number): string => {
  const value = details.at(index);
  return value === undefined || value === "*" ? "" : value;
};

/**
 * Whether a morpheme that IPADIC calls dependent is still a word of its own.
 *
 * 時, こと and ところ are nouns with a clause in front: 帰る時 is two words, and folding 時 away left the hover saying "to return" over it. の and ん stay with their verb (食べるんです), as do the stems of 〜ようだ and 〜みたいだ, which have grammar notes.
 */
const standsAlone = (surface: string, details: readonly string[]): boolean =>
  feature(details, IPADIC_POS) === "名詞" &&
  feature(details, IPADIC_SUBCATEGORY1) === "非自立" &&
  ["一般", "副詞可能"].includes(feature(details, IPADIC_SUBCATEGORY2)) &&
  surface !== "の" &&
  surface !== "ん";

export const segment = async (text: string): Promise<DetailedSegment[]> => {
  const tokenizer = await getTokenizer();
  const tokens = tokenizer.tokenize(text);
  const segments: DetailedSegment[] = [];
  /** Whether the last segment is a noun of time (昨日), which する does not make a verb: 昨日した is "did it yesterday". */
  let afterTime = false;
  for (const token of tokens) {
    const { details, surface } = token;
    const baseForm = feature(details, IPADIC_BASE_FORM);
    const subcategory1 = feature(details, IPADIC_SUBCATEGORY1);
    const pos = toPartOfSpeech(feature(details, IPADIC_POS), subcategory1);
    const morpheme: MorphemeDto = {
      surface,
      lemma: baseForm === "" ? surface : baseForm,
      reading: feature(details, IPADIC_READING),
      pos
    };
    const prev = segments.at(-1);
    // Fold auxiliaries and suffixal する / inflectional suffixes onto the previous content
    // segment, so a "segment" is a searchable unit (勉強する, not 勉強 + し + ます).
    const isSuffix =
      pos === "auxiliary" ||
      (baseForm === "する" && !afterTime) ||
      subcategory1 === "接尾" ||
      (subcategory1 === "非自立" && !standsAlone(surface, details));
    // Not onto a particle or punctuation: neither is a word that something can end.
    if (isSuffix && prev && prev.pos !== "particle" && prev.pos !== "other") {
      prev.surface += surface;
      // The reading has to grow with the surface: furigana alignment reads the WHOLE segment
      // (見せました needs ミセマシタ, not the head's ミセ), and a short reading would make every
      // conjugated verb fail to align.
      prev.reading += morpheme.reading;
      prev.parts.push(morpheme);
      // Promote noun + する → verb (サ変); otherwise keep the content word's lemma/pos.
      if (prev.pos === "noun" && baseForm === "する") prev.pos = "verb";
      continue;
    }
    segments.push({
      surface,
      lemma: morpheme.lemma,
      reading: morpheme.reading,
      pos,
      parts: [morpheme]
    });
    afterTime = pos === "noun" && subcategory1 === "副詞可能";
  }
  return segments;
};

/** Number of *content* (searchable) segments — used to decide whether to show a breakdown. */
export const contentSegmentCount = (segments: SegmentDto[]): number =>
  segments.filter((s) => s.pos !== "particle" && s.pos !== "auxiliary").length;
