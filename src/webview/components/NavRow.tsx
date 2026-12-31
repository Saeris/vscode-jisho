import { Button } from "react-aria-components";
import { Icon } from "./Icon";
import styles from "./NavRow.module.css";

/** A list of rows that each open another page. It reaches both edges of a padded view body, so a row's hover fill does too. */
export const NavRows = ({
  children
}: {
  children: React.ReactNode;
}): React.ReactElement => <ul className={styles.rows}>{children}</ul>;

interface NavRowProps {
  children: React.ReactNode;
  /** Quiet text before the chevron, such as how many words a category holds. */
  count?: string;
  /** Names the row when its text alone is not enough. */
  label?: string;
  isDisabled?: boolean;
  onPress: () => void;
}

/** One row that opens a page: a browse category, a kanji's stroke order, a word's other examples. */
export const NavRow = ({
  children,
  count,
  label,
  isDisabled,
  onPress
}: NavRowProps): React.ReactElement => (
  <li>
    <Button
      className={styles.row}
      onPress={onPress}
      isDisabled={isDisabled}
      aria-label={label}
    >
      <span className={styles.label}>{children}</span>
      {count === undefined ? null : (
        <span className={styles.count}>{count}</span>
      )}
      <span className={styles.chevron}>
        <Icon name="chevron-right" />
      </span>
    </Button>
  </li>
);
