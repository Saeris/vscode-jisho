import { useCallback, useEffect, useRef } from "react";
import type { NavEvent, View } from "./machines/navigation";

/**
 * Keep keyboard focus in the panel when the view changes.
 *
 * The row that opened a word disappears with its view, and focus fell to the document's body: the next Tab started from the top, and a screen reader was left on nothing. A new view takes focus at its start, and going back returns it to the row that was left.
 *
 * Returns the `send` to navigate with, because the row has to be remembered BEFORE the view changes.
 */
export const useFocusOnNavigate = (
  stack: readonly View[],
  send: (event: NavEvent) => void
): ((event: NavEvent) => void) => {
  /** What had focus when each level of the stack was left. */
  const left = useRef<Array<Element | null>>([]);
  const depth = useRef(stack.length);
  const shown = useRef(stack.at(-1));

  useEffect(() => {
    const view = stack.at(-1);
    const back = stack.length < depth.current;
    const changed = view !== shown.current;
    depth.current = stack.length;
    shown.current = view;
    // Not while the reader works elsewhere: "Look Up Selection" changes the view from the editor.
    if (!changed || !document.hasFocus()) return;
    const active = document.activeElement;
    // Something visible has focus, such as a field the new view focuses itself.
    if (
      active !== null &&
      active !== document.body &&
      active.checkVisibility()
    ) {
      return;
    }
    const before = back ? left.current[stack.length] : undefined;
    const target =
      before?.isConnected === true && before.checkVisibility()
        ? before
        : [...document.querySelectorAll("[data-view-start]")].find((el) =>
            el.checkVisibility()
          );
    if (target instanceof HTMLElement) target.focus({ preventScroll: true });
  }, [stack]);

  return useCallback(
    (event) => {
      left.current[depth.current] = document.activeElement;
      send(event);
    },
    [send]
  );
};
