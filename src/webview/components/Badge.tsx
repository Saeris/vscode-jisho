import styles from "./Badge.module.css";

interface BadgeProps {
  children: React.ReactNode;
  /**
   * What the badge means, as a native `title`.
   *
   * Deliberately NOT the themed `InfoTip` the interactive pills use. `TooltipTrigger` goes through
   * React Aria's `Pressable`, which requires the trigger to carry an interactive widget role
   * (`button`, `link`, …) and rejects `note`. A badge is a LABEL — giving it `role="button"` to
   * satisfy that check would announce a button with no action to a screen reader and put ten
   * non-actions in the tab order of a word page. An unstyled tooltip is the smaller cost.
   */
  title?: string;
}

export const Badge = ({ children, title }: BadgeProps): React.ReactElement => (
  <span className={styles.badge} title={title}>
    {children}
  </span>
);
