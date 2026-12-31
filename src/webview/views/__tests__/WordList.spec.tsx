import { describe, expect, it, vi } from "vite-plus/test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { renderWithNavigation } from "../../__tests__/navigationHarness";
import type { SearchResultDto } from "../../../shared/messages";
import { WordList } from "../WordList";

const word: SearchResultDto = {
  id: "1",
  headword: "会う",
  reading: "あう",
  glossPreview: "to meet",
  common: true,
  jlpt: 5
};

const orders: string[] = [];
vi.mock("../../queries", () => ({
  browseQuery: (id: string, order: string) => ({
    queryKey: ["browse", id, order],
    queryFn: () => {
      orders.push(order);
      return { results: [word], kanji: [], names: [], total: 1 };
    }
  })
}));

const openList = async (id: string): Promise<HTMLElement> => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  renderWithNavigation(
    <QueryClientProvider client={client}>
      <WordList id={id} />
    </QueryClientProvider>
  );
  return screen.findByRole("option", { name: /会う/u });
};

describe("a category's word list", () => {
  it("leaves out the level that names the list", async () => {
    // WHY: "N5" on all 653 rows of the N5 list says nothing, and it hides the marker that does differ from row to row.
    const inLevel = await openList("jlpt-n5");
    expect(within(inLevel).queryByText("N5")).toBeNull();
    expect(within(inLevel).getByText("common")).toBeVisible();
  });

  it("shows the level in a list that is not about it", async () => {
    const elsewhere = await openList("noun");
    expect(within(elsewhere).getByText("N5")).toBeVisible();
  });

  it("offers the two orders as one choice, and asks for the one picked", async () => {
    // WHY: exactly one order is always on, so a screen reader should hear a choice of two, not two switches.
    await openList("jlpt-n5");
    expect(screen.getByRole("radio", { name: "あ–ん" })).toBeChecked();
    await userEvent.click(screen.getByRole("radio", { name: "By frequency" }));
    expect(screen.getByRole("radio", { name: "By frequency" })).toBeChecked();
    expect(orders).toContain("frequency");
  });
});
