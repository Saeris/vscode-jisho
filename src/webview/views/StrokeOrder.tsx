import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ToggleButton,
  ToggleButtonGroup,
  type Selection
} from "react-aria-components";
import type { RegionalDrawingDto } from "../../shared/messages";
import { kanjiQuery, regionalStrokesQuery, strokeSvgQuery } from "../queries";
import { COLUMN_LANGS, asWritten, columnNames } from "../regionalForms";
import { DetailView } from "../components/DetailView";
import { StrokeChart } from "../components/StrokeChart";
import { StrokePlayer } from "../components/StrokePlayer";
import choice from "../components/Choice.module.css";
import heading from "../components/Heading.module.css";
import styles from "./StrokeOrder.module.css";

/**
 * How many strokes the drawing has.
 *
 * Counts DISTINCT stroke ordinals, not paths. They were the same thing until kana arrived: a
 * self-crossing kana stroke is painted as two clipped fragments sharing one `--stroke` (あ's third
 * is `c3a` + `c3b`), so counting paths reports あ as 4 strokes and the chart renders a fourth step
 * identical to the third.
 */
const countStrokes = (svg: string): number =>
  new Set(
    [...svg.matchAll(/--stroke:(?<stroke>\d+)/g)].map(
      (match) => match.groups?.stroke
    )
  ).size;

interface StrokeOrderProps {
  literal: string;
  onOpenKanji: (literal: string) => void;
  onFindByPart: (parts: string[]) => void;
}

const StrokeBody = ({
  svg,
  literal,
  onOpenPart
}: {
  svg: string;
  literal: string;
  onOpenPart: (literal: string) => void;
}): React.ReactElement => {
  const strokeCount = countStrokes(svg);
  return (
    <>
      <StrokePlayer
        svg={svg}
        strokeCount={strokeCount}
        onOpenPart={onOpenPart}
      />
      <section className={styles.section}>
        <h2 className={`${heading.section} ${styles.heading}`}>
          Chart
          <span className={styles.count}>{strokeCount} strokes</span>
        </h2>
        <StrokeChart svg={svg} strokeCount={strokeCount} literal={literal} />
      </section>
    </>
  );
};

/**
 * Stroke order by region: one choice per distinct drawing, labelled with the regions it shows,
 * Japan's first. A form with no drawing says so, rather than borrowing another region's order,
 * because a different order is exactly what the reader is checking (spec 22).
 */
const RegionalStrokes = ({
  drawings,
  onOpenPart
}: {
  drawings: RegionalDrawingDto[];
  onOpenPart: (literal: string) => void;
}): React.ReactElement => {
  const [chosen, setChosen] = useState(0);
  // The caller passes two or more drawings; `chosen` is always one of their indexes.
  const drawing = drawings[chosen];
  return (
    <>
      <ToggleButtonGroup
        aria-label="Whose stroke order"
        className={`${choice.group} ${styles.regions}`}
        selectionMode="single"
        disallowEmptySelection
        selectedKeys={new Set([String(chosen)])}
        onSelectionChange={(keys: Selection) => {
          if (keys === "all") return;
          const next = Number(keys.values().next().value);
          if (Number.isInteger(next)) setChosen(next);
        }}
      >
        {drawings.map((option, index) => (
          <ToggleButton
            key={`${option.char}-${option.columns.join("")}`}
            id={String(index)}
            className={choice.choice}
          >
            {columnNames(option.columns)}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      {drawing.svg ? (
        <StrokeBody
          svg={drawing.svg}
          literal={drawing.char}
          onOpenPart={onOpenPart}
        />
      ) : (
        <p className={styles.status}>
          There is no stroke-order drawing for{" "}
          <span lang={COLUMN_LANGS[drawing.columns[0] ?? 3]}>
            {drawing.char}
          </span>{" "}
          {asWritten(drawing.columns)}.
        </p>
      )}
    </>
  );
};

/**
 * Stroke order as its own pushed view: the animated player plus the step-by-step chart. Kept off
 * the kanji detail deliberately — that page leads with meaning/readings for translation work, and
 * stroke practice is a destination you opt into (docs/STROKE-ORDER.md).
 */
export const StrokeOrder = ({
  literal,
  onOpenKanji,
  onFindByPart
}: StrokeOrderProps): React.ReactElement => {
  const query = useQuery(strokeSvgQuery(literal));
  // The kanji's regional drawings (spec 22, phase 4); one or none means there is nothing to choose.
  const regional = useQuery(regionalStrokesQuery(literal)).data ?? [];
  const queryClient = useQueryClient();

  // A part is a kanji in its own right (頁) or a radical-only shape (⻌). Route by which detail
  // page can actually exist — a Kanjidic entry wins; otherwise preselect it in the radical picker.
  const openPart = async (part: string): Promise<void> => {
    const kanji = await queryClient.query(kanjiQuery(part));
    if (kanji === null) {
      onFindByPart([part]);
    } else {
      onOpenKanji(part);
    }
  };

  return (
    <DetailView
      query={query}
      // Not every character in the dictionary has an AnimCJK drawing (rare/variant forms).
      empty="No stroke-order drawing is available for this character."
      above={
        <h1 className={heading.title}>
          <span lang="ja">{literal}</span> stroke order
        </h1>
      }
    >
      {(svg) =>
        regional.length > 1 ? (
          <RegionalStrokes
            drawings={regional}
            onOpenPart={(part) => void openPart(part)}
          />
        ) : (
          <StrokeBody
            svg={svg}
            literal={literal}
            onOpenPart={(part) => void openPart(part)}
          />
        )
      }
    </DetailView>
  );
};
