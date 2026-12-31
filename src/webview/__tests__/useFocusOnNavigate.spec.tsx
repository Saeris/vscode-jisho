import { useReducer } from "react";
import { describe, expect, it } from "vite-plus/test";
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import type { NavEvent, View } from "../machines/navigation";
import { useFocusOnNavigate } from "../useFocusOnNavigate";

const step = (stack: View[], event: NavEvent): View[] =>
  event.type === "openWord"
    ? [...stack, { name: "wordDetail", id: event.id }]
    : stack.slice(0, -1);

/** Two rows, and a page above them with a Back button: the shape of the panel. */
const Panel = (): React.ReactElement => {
  const [stack, dispatch] = useReducer(step, [{ name: "search" }] as View[]);
  const send = useFocusOnNavigate(stack, dispatch);
  const root = stack.length === 1;
  return (
    <>
      <div style={{ display: root ? undefined : "none" }}>
        {["1", "2"].map((id) => (
          <button
            key={id}
            type="button"
            onClick={() => send({ type: "openWord", id })}
          >
            {`word ${id}`}
          </button>
        ))}
      </div>
      {root ? null : (
        <button
          type="button"
          data-view-start=""
          onClick={() => send({ type: "back" })}
        >
          Back
        </button>
      )}
    </>
  );
};

describe("useFocusOnNavigate", () => {
  it("moves focus into the new view, and back to the row it was opened from", async () => {
    // WHY: opening a word removed the focused row, and focus fell to the body. A keyboard user then tabbed through the whole panel to reach the page, and again to find their place in the list.
    render(<Panel />);
    screen.getByRole("button", { name: "word 2" }).focus();
    await userEvent.keyboard("{Enter}");
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Back" })
    );
    await userEvent.keyboard("{Enter}");
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "word 2" })
    );
  });
});
