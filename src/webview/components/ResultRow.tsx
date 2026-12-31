import { Button, ListBoxItem } from "react-aria-components";
import type {
  KanjiResultDto,
  NameResultDto,
  SearchResultDto
} from "../../shared/messages";
import { Badge } from "./Badge";
import { JlptBadge } from "./JlptBadge";
import styles from "./ResultRow.module.css";

/*
 * The rows for words, names and kanji. A word looks the same whether it was searched for, browsed to, or listed on a kanji's page, so a reader learns the layout once.
 */

/** What a word or name row says: headword, reading and markers on the first line, meaning on the second. */
const Entry = ({
  headword,
  reading,
  gloss,
  children
}: {
  headword: string;
  reading: string;
  gloss: string;
  /** Markers after the reading. */
  children?: React.ReactNode;
}): React.ReactElement => (
  <>
    <span className={styles.top}>
      <span className={styles.headword} lang="ja">
        {headword}
      </span>
      {reading === "" ? null : (
        <span className={styles.reading} lang="ja">
          {reading}
        </span>
      )}
      {children}
    </span>
    <span className={styles.gloss}>{gloss}</span>
  </>
);

/** What a kanji row says: the character, its meanings, then its readings, one line for each entry. */
const KanjiEntry = ({
  literal,
  meaning,
  readings
}: {
  literal: string;
  meaning: string;
  readings: string[];
}): React.ReactElement => (
  <>
    <span className={styles.literal} lang="ja">
      {literal}
    </span>
    <span className={styles.info}>
      <span className={styles.meaning}>{meaning}</span>
      {readings.map((line) => (
        <span key={line} className={styles.gloss} lang="ja">
          {line}
        </span>
      ))}
    </span>
  </>
);

export const WordRow = ({
  item,
  isFullMatch = false,
  hideJlpt = false
}: {
  item: SearchResultDto;
  /** The entry for the whole query, set larger than the fragments listed under it. */
  isFullMatch?: boolean;
  /** For a list of one JLPT level, where the marker would repeat the list's own name on every row. */
  hideJlpt?: boolean;
}): React.ReactElement => (
  <ListBoxItem
    id={item.id}
    textValue={item.headword}
    className={styles.row}
    data-full-match={isFullMatch || undefined}
  >
    <Entry
      headword={item.headword}
      reading={item.reading}
      gloss={item.glossPreview}
    >
      {item.common ? <Badge>common</Badge> : null}
      {hideJlpt ? null : <JlptBadge level={item.jlpt} />}
    </Entry>
  </ListBoxItem>
);

export const NameRow = ({
  item
}: {
  item: NameResultDto;
}): React.ReactElement => (
  <ListBoxItem id={item.id} textValue={item.headword} className={styles.row}>
    <Entry
      headword={item.headword}
      reading={item.reading}
      gloss={item.translationPreview}
    >
      {item.types.length > 0 ? (
        <span className={styles.note}>{item.types.join(", ")}</span>
      ) : null}
    </Entry>
  </ListBoxItem>
);

export const KanjiRow = ({
  item
}: {
  item: KanjiResultDto;
}): React.ReactElement => (
  <ListBoxItem
    id={item.literal}
    textValue={item.literal}
    className={`${styles.row} ${styles.kanji}`}
  >
    <KanjiEntry
      literal={item.literal}
      meaning={item.meaningPreview}
      readings={[
        [item.onPreview, item.kunPreview].filter(Boolean).join("　")
      ].filter(Boolean)}
    />
  </ListBoxItem>
);

/** The same rows as buttons, for a page that lists a few of them among other things. */
export const WordLink = ({
  item,
  onPress
}: {
  item: { headword: string; reading: string; glossPreview: string };
  onPress: () => void;
}): React.ReactElement => (
  <Button
    className={`${styles.row} ${styles.link}`}
    onPress={onPress}
    aria-label={`Open ${item.headword}`}
  >
    <Entry
      headword={item.headword}
      reading={item.reading}
      gloss={item.glossPreview}
    />
  </Button>
);

export const KanjiLink = ({
  literal,
  meaning,
  readings,
  onPress
}: {
  literal: string;
  meaning: string;
  readings: string[];
  onPress: () => void;
}): React.ReactElement => (
  <Button
    className={`${styles.row} ${styles.link} ${styles.kanji}`}
    onPress={onPress}
    aria-label={`View kanji ${literal}`}
  >
    <KanjiEntry literal={literal} meaning={meaning} readings={readings} />
  </Button>
);
