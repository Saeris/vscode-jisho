import { useQuery } from "@tanstack/react-query";
import { Button } from "react-aria-components";
import type { KanjiDetailDto } from "../../shared/messages";
import { useNavigate, type Navigation } from "../navigation";
import { kanjiQuery } from "../queries";
import { Badge } from "../components/Badge";
import { CopyButton } from "../components/CopyButton";
import { DetailView } from "../components/DetailView";
import { RegionalSummary } from "../components/RegionalSummary";
import { SequencePlayButton } from "../components/PlayButton";
import { Term } from "../components/Term";
import { WaniKaniLink } from "../components/WaniKaniLink";
import { KanjiTile, KanjiTiles } from "../components/KanjiTile";
import { NavRow, NavRows } from "../components/NavRow";
import { WordLink } from "../components/ResultRow";
import heading from "../components/Heading.module.css";
import styles from "./KanjiDetail.module.css";

interface KanjiDetailProps {
  literal: string;
}

const ReadingRow = ({
  label,
  readings
}: {
  label: string;
  readings: string[];
}): React.ReactElement | null => {
  if (readings.length === 0) return null;
  return (
    <p className={styles.readingRow}>
      <span className={styles.readingLabel}>
        <Term>{label}</Term>
      </span>
      <span lang="ja">{readings.join("、")}</span>
      <SequencePlayButton readings={readings} label={`${label} readings`} />
    </p>
  );
};

const KanjiBody = ({
  kanji,
  openKanji,
  openWord,
  openStrokeOrder,
  openComponentTree,
  openRegionalForms,
  openRadicals
}: {
  kanji: KanjiDetailDto;
} & Pick<
  Navigation,
  | "openKanji"
  | "openWord"
  | "openStrokeOrder"
  | "openComponentTree"
  | "openRegionalForms"
  | "openRadicals"
>): React.ReactElement => (
  <>
    <div className={styles.hero}>
      {/* Copying the character is a primary action here: the point of this extension is getting
          Japanese into the document you're writing next door. */}
      <CopyButton
        className={styles.literalCopy}
        value={kanji.literal}
        label={`Copy ${kanji.literal}`}
      >
        <span className={styles.literal} lang="ja">
          {kanji.literal}
        </span>
      </CopyButton>
      <div className={styles.badges}>
        {kanji.strokeCount === null ? null : (
          <Badge>{kanji.strokeCount} strokes</Badge>
        )}
        {kanji.grade === null ? null : (
          <Badge title="School grade">grade {kanji.grade}</Badge>
        )}
        {kanji.jlpt === null ? null : <Badge>JLPT N{kanji.jlpt}</Badge>}
        {kanji.frequency === null ? null : (
          <Badge title="Newspaper frequency rank">
            freq #{kanji.frequency}
          </Badge>
        )}
        <WaniKaniLink term={kanji.literal} />
      </div>
    </div>

    {kanji.meanings.length > 0 ? (
      <p className={styles.meanings}>{kanji.meanings.join(", ")}</p>
    ) : null}

    <ReadingRow label="On" readings={kanji.on} />
    <ReadingRow label="Kun" readings={kanji.kun} />
    <ReadingRow label="Nanori" readings={kanji.nanori} />

    <div className={styles.links}>
      <NavRows>
        <NavRow onPress={() => openStrokeOrder(kanji.literal)}>
          Stroke order
        </NavRow>
        {kanji.hasTree ? (
          <NavRow onPress={() => openComponentTree(kanji.literal)}>
            Component tree
          </NavRow>
        ) : null}
        <RegionalSummary literal={kanji.literal} onOpen={openRegionalForms} />
      </NavRows>
    </div>

    {kanji.components.length > 0 ? (
      <div className={styles.section}>
        {/* "Parts", not "Radicals" — Kradfile is a visual decomposition, not the classical 214
            Kangxi radicals, and Jisho uses the same wording for the same data. Calling these
            radicals would overclaim. */}
        <h2 className={heading.section}>Parts</h2>
        <div className={styles.componentGrid} lang="ja">
          {kanji.components.map((c) => (
            <Button
              key={c.literal}
              className={styles.component}
              // Every part stays tappable (as on Jisho), but the destination depends on what the
              // part IS: a real kanji opens its detail; a stroke-shape proxy (ノ ハ マ ユ ヨ ｜) has
              // no Kanjidic entry, so it opens the radical picker seeded with it — "kanji built
              // from this part", which is the question tapping it actually asks.
              onPress={() =>
                c.hasDetail ? openKanji(c.literal) : openRadicals([c.literal])
              }
              aria-label={
                c.hasDetail
                  ? `Open ${c.literal}`
                  : `Find kanji containing ${c.literal}`
              }
            >
              {c.literal}
            </Button>
          ))}
        </div>
      </div>
    ) : null}

    {kanji.similar.length > 0 ? (
      <div className={styles.section}>
        {/* Look-alike kanji learners confuse (Yencken confusion data for jōyō, a component heuristic
            otherwise). Each tile shows the character with a one-word meaning beneath it, so the row
            reads as "kanji that look alike but MEAN different things" — distinct from the Parts grid.
            Tap to open its detail and compare. An approximation, so the heading says "similar", not
            "confused with". */}
        <h2 className={heading.section}>Similar kanji</h2>
        <KanjiTiles>
          {kanji.similar.map((s) => (
            <KanjiTile
              key={s.literal}
              literal={s.literal}
              meaning={s.meaning}
              label={
                s.meaning
                  ? `Open ${s.literal} (${s.meaning})`
                  : `Open ${s.literal}`
              }
              onPress={() => openKanji(s.literal)}
            />
          ))}
        </KanjiTiles>
      </div>
    ) : null}

    {kanji.words.length > 0 ? (
      <div className={styles.section}>
        <h2 className={heading.section}>Words</h2>
        <ul className={styles.wordList}>
          {kanji.words.map((w) => (
            <li key={w.id}>
              <WordLink item={w} onPress={() => openWord(w.id)} />
            </li>
          ))}
        </ul>
      </div>
    ) : null}
  </>
);

export const KanjiDetail = ({
  literal
}: KanjiDetailProps): React.ReactElement => {
  // Navigation arrives from context rather than from App, which used to hand this view five
  // closures. Passing the actions inward to `KanjiBody` is ordinary local wiring — the win was
  // removing the thread from App through here, not forbidding props inside one file.
  const {
    openKanji,
    openWord,
    openStrokeOrder,
    openComponentTree,
    openRegionalForms,
    openRadicals
  } = useNavigate();
  return (
    <DetailView query={useQuery(kanjiQuery(literal))} empty="Kanji not found.">
      {(kanji) => (
        <KanjiBody
          kanji={kanji}
          openKanji={openKanji}
          openWord={openWord}
          openStrokeOrder={openStrokeOrder}
          openComponentTree={openComponentTree}
          openRegionalForms={openRegionalForms}
          openRadicals={openRadicals}
        />
      )}
    </DetailView>
  );
};
