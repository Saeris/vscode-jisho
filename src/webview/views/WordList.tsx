import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Header,
  ListBox,
  ListBoxSection,
  ToggleButton,
  ToggleButtonGroup,
  type Selection
} from "react-aria-components";
import type { SearchResultDto } from "../../shared/messages";
import {
  CLASSIFIER_BY_ID,
  CLASSIFIER_GROUP_BY_ID
} from "../../shared/classifiers";
import { TABS } from "../machines/navigation";
import {
  gojuonHead,
  gojuonRow,
  GOJUON_HEADS,
  GOJUON_ROWS
} from "../../shared/kana";
import { useNavigate } from "../navigation";
import { browseQuery } from "../queries";
import { BrowseHeader } from "../components/BrowseHeader";
import { LoadError } from "../components/LoadError";
import { Loading } from "../components/Loading";
import { KanjiRow, NameRow, WordRow } from "../components/ResultRow";
import choice from "../components/Choice.module.css";
import styles from "./WordList.module.css";

/**
 * One classifier's words (#54) — the list a browse tap or a `#tag` opens.
 *
 * Ordered by GOJŪON by default. This list is an index: a reader arriving at "N5 vocabulary" is
 * usually looking for a particular word, and kana order plus the jump rail is how a Japanese
 * dictionary is navigated. Frequency is the alternative, for reading the list as a study order
 * rather than searching it.
 */
export const WordList = ({ id }: { id: string }): React.ReactElement => {
  const [order, setOrder] = useState<"gojuon" | "frequency">("gojuon");
  const {
    back,
    home,
    openWord,
    openKanji,
    openName,
    openBrowse,
    selectBrowseGroup,
    tab
  } = useNavigate();
  const classifier = CLASSIFIER_BY_ID.get(id);
  const group = CLASSIFIER_GROUP_BY_ID.get(id);
  /**
   * Whether the trail can name a real parent.
   *
   * Only the Vocab and Kanji tabs are browse HIERARCHIES. Reaching this list from Search — a `#tag`,
   * or a grammar pill on a word page — is graph traversal, so the root crumb becomes ⌂ rather than
   * claiming the reader came through a section they did not.
   */
  // `home` is offered only above a second page. There the tab is where the reader started, and not where they came from.
  const fromTab = home === undefined && (tab === "vocab" || tab === "kanji");
  const tabLabel = TABS.find((t) => t.id === tab)?.label ?? "Home";
  const { data, isPending, error, refetch } = useQuery(browseQuery(id, order));
  const listRef = useRef<HTMLDivElement>(null);

  const results = data?.results ?? [];
  /**
   * Kanji rows, for `#kanji`. Only one of the two arrays is ever populated, so branching on which
   * one has content is simpler than branching on the classifier's kind — and it keeps the empty
   * state, the header and the ordering controls shared between both.
   */
  const kanji = data?.kanji ?? [];
  const names = data?.names ?? [];
  const isKanjiList = kanji.length > 0;
  const isNameList = names.length > 0;
  /** Neither kanji nor names sort by reading or frequency, so the ordering controls do not apply. */
  const isWordList = !isKanjiList && !isNameList;

  /**
   * The list grouped under kana headings, in syllabary order.
   *
   * Only meaningful in gojūon order — in frequency order the readings are in no particular
   * sequence, so headings would carve the list at arbitrary points and the rail would scroll
   * somewhere unrelated to its label.
   */
  const sections = useMemo(() => {
    if (order !== "gojuon") return [];
    const byRow = new Map<string, SearchResultDto[]>();
    for (const r of results) {
      const row = gojuonRow(r.reading === "" ? r.headword : r.reading);
      if (row === undefined) continue;
      byRow.set(row, [...(byRow.get(row) ?? []), r]);
    }
    // Driven by GOJUON_ROWS rather than by insertion order, so the sections come out in syllabary
    // order regardless of how the rows happened to arrive.
    return GOJUON_ROWS.flatMap((row) => {
      const items = byRow.get(row);
      return items === undefined ? [] : [{ row, items }];
    });
  }, [results, order]);

  const present = useMemo(
    () => new Set(sections.map((s) => s.row)),
    [sections]
  );

  /**
   * Scroll a kana section to the TOP of the list viewport, the way a thumb index behaves.
   *
   * Falls forward to the next section that EXISTS when the tapped one does not. That is what keeps
   * the compact rail (row-heads only, on a short panel) honest: tapping や lands on ゆ when や
   * itself has no words, rather than doing nothing.
   */
  const jumpTo = (row: string): void => {
    const list = listRef.current;
    const from = GOJUON_ROWS.indexOf(row);
    const target =
      sections.find((s) => GOJUON_ROWS.indexOf(s.row) >= from)?.row ?? row;
    const heading = list?.querySelector<HTMLElement>(`[data-row="${target}"]`);
    if (!list || !heading) return;
    // `scrollTop` arithmetic rather than `scrollIntoView`: the latter aligns to the nearest edge
    // or scrolls ancestors, and what is wanted here is specifically "this heading, at the top of
    // the list area".
    list.scrollTop +=
      heading.getBoundingClientRect().top - list.getBoundingClientRect().top;
  };

  return (
    <div className={styles.container}>
      {/* One row where there were two: the trail carries the title, and the count sits on the same
          line. The old `← Back` bar plus a title row made the header taller on this view than on
          the level above it, so every drill-in shifted the list underneath. See BrowseHeader.

          The root crumb is the TAB the reader left (`Vocab`/`Kanji`), because that is the parent
          they drilled through. Arriving any other way — a `#tag`, a grammar pill on a word page —
          is graph traversal with no canonical parent, so it gets ⌂ instead of a tab name that would
          describe a route not taken.

          Each upward crumb goes where its LABEL says, which needs two different actions when we
          came from a tab. Popping the stack lands on the tab still drilled into its group — that is
          the middle crumb's destination, not the root's. The root additionally resets the tab's
          drill level, which is why that level lives on the machine rather than inside `BrowseTab`
          (see `NavContext.browseGroup`). Wiring both to the same pop was the reported bug: tapping
          `Vocab` from `Vocab › Subject › Computing` went one step up instead of to the top. */}
      <BrowseHeader
        crumbs={[
          fromTab
            ? {
                label: tabLabel,
                onPress: () => {
                  selectBrowseGroup(undefined);
                  back();
                }
              }
            : {
                label: "Back to search",
                icon: "home",
                onPress: home ?? back
              },
          ...(group === undefined
            ? []
            : [
                {
                  label: group.label,
                  // From a tab the group is already open behind this view, so popping reveals it.
                  // From a `#tag` there is no such tab state, so the tree gets pushed properly.
                  onPress: fromTab ? back : (): void => openBrowse(group.id)
                }
              ]),
          { label: classifier?.label ?? id }
        ]}
        count={
          data === undefined
            ? undefined
            : `${data.total.toLocaleString()} ${isKanjiList ? "kanji" : isNameList ? "names" : "words"}`
        }
      />

      {/* Ordering controls are for WORD lists only. A kanji has no reading to sort gojūon by, so
          offering あ–ん there would be a control that cannot do anything — the list is ordered by
          newspaper frequency then stroke count, which is what a character list wants. */}
      {isWordList ? (
        <ToggleButtonGroup
          aria-label="Sort order"
          className={`${choice.group} ${styles.orderRow}`}
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={new Set([order])}
          onSelectionChange={(keys: Selection) => {
            if (keys === "all") return;
            const next = keys.values().next().value;
            if (next === "gojuon" || next === "frequency") setOrder(next);
          }}
        >
          <ToggleButton id="gojuon" className={choice.choice}>
            あ–ん
          </ToggleButton>
          <ToggleButton id="frequency" className={choice.choice}>
            By frequency
          </ToggleButton>
        </ToggleButtonGroup>
      ) : null}

      <div className={styles.listWrap}>
        {/* The kana rail, only in gojūon order. Every heading is shown even when empty, so the
            rail's shape is the same in every category — a control that reflows per list is harder
            to aim at than one that does not. */}
        {order === "gojuon" && results.length > 0 ? (
          <nav className={styles.rail} aria-label="Jump to kana">
            {GOJUON_ROWS.map((row) => {
              const isHead = GOJUON_HEADS.includes(row);
              // A row-head stays enabled whenever ANY section in its row has words, because the
              // compact rail falls forward — tapping や with only ゆ present must still work.
              const reachable = isHead
                ? sections.some((s) => gojuonHead(s.row) === row)
                : present.has(row);
              return (
                <button
                  key={row}
                  type="button"
                  className={styles.railKey}
                  // Marks the ten row-heads: the compact rail (short panel) hides everything else.
                  data-head={isHead ? "" : undefined}
                  disabled={!reachable}
                  onClick={() => jumpTo(row)}
                >
                  {row}
                </button>
              );
            })}
          </nav>
        ) : null}

        <div className={styles.list} ref={listRef}>
          {isPending ? (
            <div className={styles.empty}>
              <Loading />
            </div>
          ) : error === null ? (
            isKanjiList ? (
              <ListBox
                aria-label={`${classifier?.label ?? id} kanji`}
                selectionMode="none"
                onAction={(key) => {
                  openKanji(String(key));
                }}
              >
                {kanji.map((item) => (
                  <KanjiRow key={item.literal} item={item} />
                ))}
              </ListBox>
            ) : isNameList ? (
              <ListBox
                aria-label={`${classifier?.label ?? id} names`}
                selectionMode="none"
                onAction={(key) => {
                  openName(String(key));
                }}
              >
                {names.map((item) => (
                  <NameRow key={item.id} item={item} />
                ))}
              </ListBox>
            ) : results.length === 0 ? (
              // An empty category is a truthful answer about the shipped dictionary, not an error —
              // most dialects have no COMMON words, and this build ships the common subset.
              <p className={styles.empty}>
                No words in this category in the installed dictionary.
              </p>
            ) : (
              <ListBox
                aria-label={`${classifier?.label ?? id} words`}
                selectionMode="none"
                onAction={(key) => {
                  openWord(String(key));
                }}
              >
                {order === "gojuon"
                  ? sections.map((section) => (
                      <ListBoxSection key={section.row} id={section.row}>
                        <Header
                          className={styles.sectionHeader}
                          data-row={section.row}
                        >
                          {section.row}
                        </Header>
                        {section.items.map((item) => (
                          <WordRow
                            key={item.id}
                            item={item}
                            hideJlpt={classifier?.kind === "jlpt"}
                          />
                        ))}
                      </ListBoxSection>
                    ))
                  : results.map((item) => (
                      <WordRow
                        key={item.id}
                        item={item}
                        hideJlpt={classifier?.kind === "jlpt"}
                      />
                    ))}
              </ListBox>
            )
          ) : (
            <div className={styles.empty}>
              <LoadError
                error={error}
                context="opening a category"
                onRetry={(): void => void refetch()}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
