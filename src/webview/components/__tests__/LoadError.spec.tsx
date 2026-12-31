import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { render, screen } from "@testing-library/react";
import type { DictionaryStatus } from "../../../shared/messages";

const status = vi.hoisted(() => ({
  current: { words: { state: "ready" }, names: { state: "ready" } }
}));

vi.mock("../../bridge", () => ({
  HostError: class extends Error {
    code: string | undefined;
    constructor(message: string, code?: string) {
      super(message);
      this.code = code;
    }
  },
  getDictionaryStatus: () => status.current,
  onDictionaryStatus: () => () => undefined,
  dictionaryAction: async () => undefined,
  reportCrash: async () => undefined
}));

const { HostError } = await import("../../bridge");
const { LoadError } = await import("../LoadError");

const show = (words: DictionaryStatus): void => {
  status.current = { words, names: { state: "ready" } };
  render(
    <LoadError
      error={new HostError("The dictionary is not ready.", "not-ready")}
      context="opening a category"
    />
  );
};

describe("a view that could not load", () => {
  beforeEach(() => {
    status.current = { words: { state: "ready" }, names: { state: "ready" } };
  });

  it("explains the dictionary's state instead of asking for a report", () => {
    // WHY: someone who opened Vocab during the first download saw an empty list, or an error to report. Neither says that it is downloading.
    show({ state: "downloading", percent: 40 });
    expect(screen.getByText(/40%/u)).toBeDefined();
    expect(screen.queryByRole("button", { name: /report/iu })).toBeNull();
  });

  it("still shows the error when the dictionary is fine", () => {
    // WHY: the notice shows nothing for a ready dictionary, and a blank view has no way out.
    show({ state: "ready" });
    expect(screen.getByText("The dictionary is not ready.")).toBeDefined();
  });
});
