import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Heading } from "react-aria-components";
import type {
  KanaDto,
  KanjiDto,
  SenseDto,
  SentenceDto,
  WordDetailDto
} from "../../shared/messages";
import { useNavigate } from "../navigation";
import { kanjiQuery, wordQuery } from "../queries";
import { conjugate } from "../conjugate";
import { CopyAsMenu } from "../components/CopyAsMenu";
import { PitchAccent } from "../components/PitchAccent";
import { CommonPill, TagPills } from "../components/TagPill";
import { WaniKaniLink } from "../components/WaniKaniLink";
import { DetailView } from "../components/DetailView";
import { ExampleSentence } from "../components/ExampleSentence";
import { Term } from "../components/Term";
import { PlayButton } from "../components/PlayButton";
import styles from "./WordDetail.module.css";
import { isKanjiChar } from "../../shared/japanese";

interface WordDetailProps {
  id: string;
}

/**
 * How many pooled sentences justify offering the "more examples" page.
 *
 * Four, from the distribution in the shipped dictionary: 47.8% of words have an empty pool, and of
 * the ones that do have a pool, 16.3% hold exactly one sentence and 32.8% hold three or fewer. A
 * page whose whole content is one or two sentences is not worth the navigation — the inline
 * per-sense examples already sit right there on this page — so the link earns its place only when
 * there is genuinely more to see.
 *
 * Deliberately not zero. Hiding only the empty case would still send a third of taps to a page
 * holding a single sentence, which reads as broken even though it technically has content.
 */
const MIN_POOL_TO_OFFER = 4;

/** The headword with each CJK character rendered as a button that opens its kanji detail. */
const Headword = ({ text }: { text: string }): React.ReactElement => {
  const { openKanji } = useNavigate();
  return (
    <>
      {Array.from(text).map((char, i) =>
        isKanjiChar(char) ? (
          <Button
            key={i}
            className={styles.kanjiChar}
            onPress={() => openKanji(char)}
            aria-label={`Open kanji ${char}`}
          >
            {char}
          </Button>
        ) : (
          <span key={i}>{char}</span>
        )
      )}
    </>
  );
};

/** How many example sentences a sense shows before "Show all". */
const EXAMPLE_PREVIEW = 2;

/**
 * Example sentences for a sense: the first couple visible inline (no collapse — hiding them made
 * the page read as if it had none), the rest behind "Show all". A dedicated examples page will
 * replace the in-place expansion once it exists (BACKLOG #20c).
 */
const Examples = ({
  sentences
}: {
  sentences: SentenceDto[];
}): React.ReactElement => {
  const { openWord } = useNavigate();
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? sentences : sentences.slice(0, EXAMPLE_PREVIEW);
  return (
    <div className={styles.examples}>
      <ul className={styles.exampleList}>
        {visible.map((s, i) => (
          <li key={i} className={styles.example}>
            <span className={styles.exampleJa} lang="ja">
              <ExampleSentence markup={s.jaFurigana} onOpenWord={openWord} />
            </span>
            <span className={styles.exampleEn}>{s.en}</span>
          </li>
        ))}
      </ul>
      {sentences.length > EXAMPLE_PREVIEW && !expanded ? (
        <Button
          className={styles.examplesTrigger}
          onPress={() => setExpanded(true)}
        >
          Show all ({sentences.length})
        </Button>
      ) : null}
    </div>
  );
};

/** Ⓐ Ⓑ Ⓒ … — Shirabe's sense markers; they double as keys for per-sense example sections. */
const senseMarker = (index: number): string =>
  index < 26 ? String.fromCodePoint(0x24b6 + index) : `(${index + 1})`;

/** A muted inline annotation: " (label: linked terms)" — Shirabe's xref formatting. */
const InlineXrefs = ({
  label,
  terms
}: {
  label: string;
  terms: string[];
}): React.ReactElement | null => {
  const { searchFor } = useNavigate();
  if (terms.length === 0) return null;
  return (
    <span className={styles.senseNote} lang="ja">
      {" ("}
      {label}
      {": "}
      {terms.map((term, i) => (
        <span key={term}>
          {i > 0 ? ", " : null}
          <Button
            className={styles.xrefLink}
            onPress={() => searchFor(term)}
            aria-label={`Search for ${term}`}
          >
            {term}
          </Button>
        </span>
      ))}
      {")"}
    </span>
  );
};

const Sense = ({
  sense,
  index
}: {
  sense: SenseDto;
  index: number;
}): React.ReactElement => {
  const notes = [
    ...sense.field.map((t) => t.description),
    ...sense.dialect.map((t) => t.description),
    ...sense.info
  ];
  return (
    <div className={styles.sense}>
      <span className={styles.senseMarker} aria-hidden="true">
        {senseMarker(index)}
      </span>
      <p className={styles.senseBody}>
        {sense.glosses.join(", ")}
        {notes.length > 0 ? (
          <span className={styles.senseNote}> ({notes.join("; ")})</span>
        ) : null}
        <InlineXrefs label="see also" terms={sense.related} />
        <InlineXrefs label="antonyms" terms={sense.antonym} />
      </p>
      {sense.sentences.length > 0 ? (
        <Examples sentences={sense.sentences} />
      ) : null}
    </div>
  );
};

/**
 * Identity of a sense's grammar row, for deciding when to repeat it.
 *
 * Codes rather than the rendered labels: two senses share a row when they carry the same TAGS, and
 * comparing codes says that directly instead of inferring it from a string that shortening could
 * make collide.
 */
const senseLabel = (sense: SenseDto): string =>
  [...sense.partOfSpeech, ...sense.misc].map((t) => t.code).join(",");

/**
 * Senses grouped Shirabe-style: the POS/usage line appears once above the run of senses it
 * governs and again only when it changes (見せる: "Ichidan verb, transitive verb" for Ⓐ–Ⓔ, then
 * "auxiliary verb" for Ⓕ–Ⓖ). Sense letters run through the whole word, not per group.
 */
const SenseList = ({ word }: { word: WordDetailDto }): React.ReactElement => (
  <div className={styles.senses}>
    {word.senses.map((sense, i) => {
      const label = senseLabel(sense);
      const changed = i === 0 || label !== senseLabel(word.senses[i - 1]);
      return (
        <div key={i} className={styles.senseRun}>
          {changed ? (
            <TagPills pos={sense.partOfSpeech} usage={sense.misc} />
          ) : null}
          <Sense sense={sense} index={i} />
        </div>
      );
    })}
  </div>
);

/**
 * Single-kanji markers for JMdict form tags, Shirabe-style (喰べる探): a superscript flag on the
 * writing plus a legend line under the senses. Only tags that mark a FORM's status get one.
 */
const FORM_MARKERS: Record<string, { mark: string; note: string } | undefined> =
  {
    sK: { mark: "探", note: "search-only form" },
    sk: { mark: "探", note: "search-only form" },
    rK: { mark: "稀", note: "rarely-used form" },
    rk: { mark: "稀", note: "rarely-used form" },
    iK: { mark: "異", note: "irregular form" },
    ik: { mark: "異", note: "irregular form" },
    oK: { mark: "旧", note: "outdated form" },
    ok: { mark: "旧", note: "outdated form" },
    io: { mark: "送", note: "irregular okurigana" },
    ateji: { mark: "当", note: "ateji (kanji chosen for sound)" },
    gikun: { mark: "訓", note: "gikun/jukujikun (reading by meaning)" }
  };

/** Legend for the form marks in use on this word — Shirabe's "探 search-only kanji form" lines. */
const MarkLegend = ({
  word
}: {
  word: WordDetailDto;
}): React.ReactElement | null => {
  const used = new Map<string, string>();
  for (const tags of [...word.kanji, ...word.kana].map((x) => x.tags)) {
    for (const tag of tags) {
      const marker = FORM_MARKERS[tag];
      if (marker) used.set(marker.mark, marker.note);
    }
  }
  if (used.size === 0) return null;
  return (
    <div className={styles.legend}>
      {[...used].map(([mark, note]) => (
        <p key={mark}>
          <span lang="ja">{mark}</span> {note}
        </p>
      ))}
    </div>
  );
};

/**
 * Shirabe's Info section: labelled fact rows. Deliberately thin for now — a frequency row needs a
 * better source than nfXX's newspaper skew (BACKLOG #32/#26).
 */
const Info = ({
  word,
  headword
}: {
  word: WordDetailDto;
  headword: string;
}): React.ReactElement => (
  <section className={styles.pageSection}>
    <Heading level={3} className={styles.sectionHeading}>
      Info
    </Heading>
    <dl className={styles.infoList}>
      {word.jlpt === null ? null : (
        <>
          <dt>JLPT</dt>
          <dd>N{word.jlpt}</dd>
        </>
      )}
      <dt>WaniKani</dt>
      <dd>
        <WaniKaniLink term={headword} />
      </dd>
    </dl>
  </section>
);

const KanjiRow = ({
  literal,
  onOpen
}: {
  literal: string;
  onOpen: () => void;
}): React.ReactElement | null => {
  const { data } = useQuery(kanjiQuery(literal));
  // Loading or no Kanjidic entry: no row. The section never dead-ends into "Kanji not found".
  if (data === undefined || data === null) return null;
  return (
    <Button
      className={styles.kanjiRow}
      onPress={onOpen}
      aria-label={`View kanji ${literal}`}
    >
      <span className={styles.kanjiRowLiteral} lang="ja">
        {literal}
      </span>
      <span className={styles.kanjiRowInfo}>
        <span className={styles.kanjiRowMeanings}>
          {data.meanings.slice(0, 5).join(", ")}
        </span>
        {data.kun.length > 0 ? (
          <span className={styles.kanjiRowReadings} lang="ja">
            {data.kun.slice(0, 5).join(", ")}
          </span>
        ) : null}
        {data.on.length > 0 ? (
          <span className={styles.kanjiRowReadings} lang="ja">
            {data.on.join(", ")}
          </span>
        ) : null}
      </span>
      <span className={styles.kanjiRowChevron} aria-hidden="true">
        ›
      </span>
    </Button>
  );
};

/** Every distinct CJK character across the word's writings, in first-appearance order. */
const kanjiChars = (word: WordDetailDto): string[] => [
  ...new Set(
    word.kanji.flatMap((k) => Array.from(k.text)).filter((c) => isKanjiChar(c))
  )
];

/** Shirabe's Kanji section: one tappable row per character, opening its kanji detail. */
const KanjiSection = ({
  word
}: {
  word: WordDetailDto;
}): React.ReactElement | null => {
  const { openKanji } = useNavigate();
  const chars = kanjiChars(word);
  if (chars.length === 0) return null;
  return (
    <section className={styles.pageSection}>
      <Heading level={3} className={styles.sectionHeading}>
        Kanji
      </Heading>
      {chars.map((c) => (
        <KanjiRow key={c} literal={c} onOpen={() => openKanji(c)} />
      ))}
    </section>
  );
};

/**
 * A conjugated form with the part that differs from the dictionary form emphasised — the eye can
 * find "what got added" without re-deriving the stem. Longest common code-point prefix against the
 * dictionary form; forms that replace the whole word (ある → ない) emphasise everything, which is
 * exactly the warning they deserve.
 */
const Inflected = ({
  dict,
  text
}: {
  dict: string;
  text: string;
}): React.ReactElement => {
  const base = Array.from(dict);
  const chars = Array.from(text);
  let i = 0;
  while (i < chars.length && i < base.length && chars[i] === base[i]) i++;
  return (
    <>
      {chars.slice(0, i).join("")}
      <span className={styles.inflection}>{chars.slice(i).join("")}</span>
    </>
  );
};

/**
 * Word-level conjugation table (Shirabe-style), a plain visible section — the split from the
 * senses is the heading, not a collapse. Renders nothing for non-conjugable words — the engine's
 * null IS the gate.
 */
const Conjugations = ({
  headword,
  word
}: {
  headword: string;
  word: WordDetailDto;
}): React.ReactElement | null => {
  // Memoized on the two things it derives from: this rebuilds a ~14-row table (and allocates the
  // flattened POS list to do it) on EVERY render of the page, including ones caused by an unrelated
  // "Show all examples" toggle. The word does not change while you are looking at it.
  const rows = useMemo(
    () =>
      conjugate(
        headword,
        word.senses.flatMap((s) => s.partOfSpeech.map((t) => t.code))
      ),
    [headword, word]
  );
  if (rows === null) return null;
  return (
    <section className={`${styles.pageSection} ${styles.conjugations}`}>
      <Heading level={3} className={styles.sectionHeading}>
        Conjugations
      </Heading>
      <table className={styles.conjTable}>
        <thead>
          <tr>
            <th scope="col">Form</th>
            <th scope="col">Affirmative</th>
            <th scope="col">Negative</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.form}>
              <th scope="row">
                <Term>{r.form}</Term>
              </th>
              <td lang="ja">
                <Inflected dict={headword} text={r.affirmative} />
                {r.colloquial === undefined ? null : (
                  <>
                    {" ("}
                    <Inflected dict={headword} text={r.colloquial} />
                    {")"}
                  </>
                )}
              </td>
              <td lang="ja">
                {r.negative === "" ? (
                  "—"
                ) : (
                  <Inflected dict={headword} text={r.negative} />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
};

/** Writings the dictionary keeps for searching, or marks as rare, outdated or irregular. */
const RARE_WRITING = new Set(["rK", "sK", "oK", "iK"]);

/** The form a word is conjugated in: its first kanji writing, unless the word is normally written in kana. する's is 為る, which nobody writes, and which does not end in する. */
const conjugatedForm = (word: WordDetailDto): string => {
  const kanji = word.kanji.at(0);
  const kana = word.kana.at(0)?.text ?? "";
  if (kanji === undefined) return kana;
  const usuallyKana =
    word.senses.at(0)?.misc.some((tag) => tag.code === "uk") === true;
  const rare =
    kanji.tags.some((tag) => RARE_WRITING.has(tag)) ||
    (usuallyKana && !kanji.common);
  return rare && kana !== "" ? kana : kanji.text;
};

const marksOf = (tags: string[]): string[] => [
  ...new Set(
    tags
      .map((t) => FORM_MARKERS[t]?.mark)
      .filter((m): m is string => m !== undefined)
  )
];

/** Superscript form flags for a writing or reading; nothing when untagged. */
const Marks = ({ tags }: { tags: string[] }): React.ReactElement | null => {
  const marks = marksOf(tags);
  if (marks.length === 0) return null;
  return (
    <sup className={styles.formMark} lang="ja">
      {marks.join("")}
    </sup>
  );
};

/** The kanji writings a reading applies to (Shirabe's 【】group): all of them, or its subset. */
const writingsFor = (kana: KanaDto, word: WordDetailDto): KanjiDto[] => {
  if (word.kanji.length === 0) return [];
  const universal =
    kana.appliesToKanji.length === 0 || kana.appliesToKanji.includes("*");
  return universal
    ? word.kanji
    : word.kanji.filter((k) => kana.appliesToKanji.includes(k.text));
};

const WordBody = ({ word }: { word: WordDetailDto }): React.ReactElement => {
  const { openMoreExamples } = useNavigate();
  // `word.kanji`/`word.kana` may be empty (kana-only words have no kanji); guard on length
  // rather than optional-chaining, which the array element type reports as always-present.
  const headword =
    word.kanji.length > 0
      ? word.kanji[0].text
      : word.kana.length > 0
        ? word.kana[0].text
        : "";

  return (
    <>
      {/* Shirabe-style headword: each reading on its own line — kana first, then the kanji
          writings THAT reading applies to in 【】. This renders appliesToKanji for free
          (一月: ひとつき【一月, ひと月】 over いちげつ【一月】). */}
      <div className={styles.writing}>
        {word.kana.map((kana, i) => (
          <div key={i} className={styles.headline} lang="ja">
            <span className={styles.headKana}>
              {kana.pitchAccents.length > 0 ? (
                <PitchAccent reading={kana.text} accents={kana.pitchAccents} />
              ) : (
                kana.text
              )}
              <Marks tags={kana.tags} />
            </span>
            {writingsFor(kana, word).length > 0 ? (
              <span className={styles.headWritings}>
                【
                {writingsFor(kana, word).map((w, j) => (
                  <span key={w.text} className={styles.writingItem}>
                    {j > 0 ? ", " : null}
                    <Headword text={w.text} />
                    <Marks tags={w.tags} />
                  </span>
                ))}
                】
              </span>
            ) : null}
            {/* The two controls act on the same reading, so they wrap together rather than the
                copy button dropping to a line of its own on a narrow sidebar. */}
            <span className={styles.headActions}>
              <PlayButton
                text={kana.text}
                label={`Play pronunciation of ${kana.text}`}
              />
              {/* Per reading line, so the furigana variants pair THIS reading with the writings
                  it actually applies to (一月 is ひとつき on one line, いちげつ on the other). */}
              <CopyAsMenu
                headword={writingsFor(kana, word)[0]?.text ?? kana.text}
                reading={kana.text}
              />
            </span>
          </div>
        ))}
        {word.common ? <CommonPill /> : null}
      </div>

      <SenseList word={word} />
      <MarkLegend word={word} />

      {/* The fuller Tatoeba example pool, on its own page. The per-sense inline examples above stay
          the curated set; this is "see many more".

          Offered only when the pool actually holds enough to be worth a page. This was previously
          unconditional on the assumption that "the pool exists for the vast majority of words" —
          measured against the shipped dictionary, that is wrong: 47.8% of words have NO pooled
          sentences, so nearly half of all taps landed on a blank page. The count is in the label
          rather than left to be discovered, so the tap is always an informed one. */}
      {word.poolExamples >= MIN_POOL_TO_OFFER ? (
        <Button
          className={styles.moreExamplesLink}
          onPress={() => openMoreExamples(word.id)}
        >
          <span aria-hidden="true">📖</span>
          {`${String(word.poolExamples)} more examples`}
          <span className={styles.chevron} aria-hidden="true">
            ›
          </span>
        </Button>
      ) : null}

      <Info word={word} headword={headword} />
      <KanjiSection word={word} />
      <Conjugations headword={conjugatedForm(word)} word={word} />
    </>
  );
};

/**
 * Navigation is read from context by the components that navigate, not threaded from here.
 *
 * KanjiDetail destructures the actions at the view and hands them to its body, which is fine at one
 * level deep. This view's consumers are five and six levels down (Sense → Examples, KanjiSection →
 * KanjiRow), so threading meant six components declaring a callback they only forwarded. The leaf
 * calling `useNavigate()` itself is the same context, minus the relay.
 */
export const WordDetail = ({ id }: WordDetailProps): React.ReactElement => (
  <DetailView query={useQuery(wordQuery(id))} empty="Word not found.">
    {(word) => <WordBody word={word} />}
  </DetailView>
);
