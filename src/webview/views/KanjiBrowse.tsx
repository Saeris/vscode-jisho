import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, ListBox, ListBoxItem } from "react-aria-components";
import {
  KANJI_LIST_BY_ID,
  KANJI_LIST_GROUPS,
  type KanjiListId
} from "../../shared/classifiers";
import { useNavigate } from "../navigation";
import { kanjiListQuery } from "../queries";
import { BrowseHeader } from "../components/BrowseHeader";
import { LoadError } from "../components/LoadError";
import { RegionalBrowse } from "./RegionalBrowse";
import styles from "./Browse.module.css";
import kanjiStyles from "./KanjiBrowse.module.css";

/**
 * The Kanji tab (#55): browse characters by JLPT level, school grade, or frequency.
 *
 * Two levels like the Vocab tab, and local state for the same reason — the tab IS the navigation
 * root, so drilling in must not push a view that would sit on top of the tab bar it lives inside.
 * Tapping a kanji does push, because that leaves the root for a detail page.
 */
/** The "Regional differences" list (spec 22, phase 7), opened beside the lists. */
const REGIONAL = "regional";

/** The top level: the groups, each with its lists. */
const GroupList = ({
  onOpen,
  onOpenRegional
}: {
  onOpen: (id: KanjiListId) => void;
  onOpenRegional: () => void;
}): React.ReactElement => (
  <div className={styles.body}>
    <h1 className={styles.title}>Kanji</h1>
    {KANJI_LIST_GROUPS.map((group) => (
      <section key={group.id}>
        <h2 className={kanjiStyles.groupTitle}>{group.label}</h2>
        {/* The JLPT group carries the two caveats a reader comparing us against another resource
            would otherwise read as our error — see shared/classifiers. */}
        {group.note === undefined ? null : (
          <p className={styles.note}>{group.note}</p>
        )}
        <ul className={styles.list}>
          {group.lists.map((l) => (
            <li key={l.id}>
              <Button
                className={styles.row}
                onPress={() => onOpen(l.id)}
                aria-label={`Browse ${l.label} kanji`}
              >
                <span className={styles.rowLabel}>{l.label}</span>
                <span className={styles.chevron} aria-hidden="true">
                  ›
                </span>
              </Button>
            </li>
          ))}
        </ul>
      </section>
    ))}
    <section>
      <h2 className={kanjiStyles.groupTitle}>Regional forms</h2>
      <p className={styles.note}>
        How China, Hong Kong, Taiwan and Japan each write a character.
      </p>
      <ul className={styles.list}>
        <li>
          <Button className={styles.row} onPress={onOpenRegional}>
            <span className={styles.rowLabel}>Regional differences</span>
            <span className={styles.chevron} aria-hidden="true">
              ›
            </span>
          </Button>
        </li>
      </ul>
    </section>
  </div>
);

/**
 * One list's characters, as a grid.
 *
 * A grid rather than the stacked rows the word lists use: a kanji's identity is its SHAPE, so the
 * character wants to be large and scannable, and the meaning/readings are the supporting detail —
 * which is how Shirabe lays the same screen out.
 */
const KanjiList = ({
  id,
  label,
  onRoot
}: {
  id: KanjiListId;
  label: string;
  onRoot: () => void;
}): React.ReactElement => {
  const { openKanji } = useNavigate();
  const { data, isPending, error, refetch } = useQuery(kanjiListQuery(id));
  const kanji = data ?? [];

  // The header renders even while loading, so the row does not appear late and shift the grid down.
  const header = (
    <BrowseHeader
      crumbs={[{ label: "Kanji", onPress: onRoot }, { label }]}
      count={
        data === undefined
          ? undefined
          : `${kanji.length.toLocaleString()} kanji`
      }
    />
  );

  if (isPending) {
    return (
      <>
        {header}
        <p className={styles.note}>Loading…</p>
      </>
    );
  }
  if (error !== null) {
    return (
      <>
        {header}
        <LoadError
          error={error}
          context="opening a kanji list"
          onRetry={(): void => void refetch()}
        />
      </>
    );
  }
  return (
    <>
      {header}
      <div className={kanjiStyles.body}>
        <ListBox
          aria-label={`${label} kanji`}
          className={kanjiStyles.grid}
          layout="grid"
          selectionMode="none"
          onAction={(key) => openKanji(String(key))}
          items={kanji}
        >
          {(item) => (
            <ListBoxItem
              id={item.literal}
              textValue={item.literal}
              className={kanjiStyles.cell}
            >
              <span className={kanjiStyles.literal} lang="ja">
                {item.literal}
              </span>
              <span className={kanjiStyles.meaning}>{item.meaningPreview}</span>
            </ListBoxItem>
          )}
        </ListBox>
      </div>
    </>
  );
};

export const KanjiBrowse = (): React.ReactElement => {
  const [list, setList] = useState<KanjiListId | typeof REGIONAL | undefined>(
    undefined
  );
  const active =
    list === undefined || list === REGIONAL
      ? undefined
      : KANJI_LIST_BY_ID.get(list);
  return (
    <div className={styles.container}>
      {list === REGIONAL ? (
        <RegionalBrowse onRoot={() => setList(undefined)} />
      ) : active === undefined || list === undefined ? (
        <GroupList onOpen={setList} onOpenRegional={() => setList(REGIONAL)} />
      ) : (
        // The trail replaces this level's heading and carries the count — same row, same component
        // as the Vocab tab and the word list, so the header's height never changes between them.
        <KanjiList
          id={list}
          label={active.label}
          onRoot={() => setList(undefined)}
        />
      )}
    </div>
  );
};
