/**
 * A view that stays as it is while another one covers it: its scroll position, its rows and its state.
 *
 * Hidden with CSS and not with React's `<Activity>`, which also runs the view's effect cleanups. A React Aria list drops its rows then and draws new ones when it is shown again, so every list came back scrolled to the top, and the row that had the focus was gone.
 */
export const Kept = ({
  visible,
  children
}: {
  visible: boolean;
  children: React.ReactNode;
}): React.ReactElement => (
  <div style={{ display: visible ? "contents" : "none" }}>{children}</div>
);
