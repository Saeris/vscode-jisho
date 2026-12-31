import { Button } from "react-aria-components";
import styles from "./KanjiTile.module.css";

/** Characters laid out in columns that fill the width there is. */
export const KanjiTiles = ({
  children
}: {
  children: React.ReactNode;
}): React.ReactElement => <div className={styles.grid}>{children}</div>;

/** One character over a short meaning, which opens or picks that character. */
export const KanjiTile = ({
  literal,
  meaning,
  label,
  onPress
}: {
  literal: string;
  /** Left out while it is not known yet. */
  meaning?: string;
  label?: string;
  onPress: () => void;
}): React.ReactElement => (
  <Button className={styles.tile} onPress={onPress} aria-label={label}>
    <span className={styles.literal} lang="ja">
      {literal}
    </span>
    {meaning ? <span className={styles.meaning}>{meaning}</span> : null}
  </Button>
);
