import styles from "./Loading.module.css";

/** What a view shows until its data arrives. */
export const Loading = ({
  children = "Loading…"
}: {
  children?: string;
}): React.ReactElement => (
  <p className={styles.loading} role="status">
    {children}
  </p>
);
