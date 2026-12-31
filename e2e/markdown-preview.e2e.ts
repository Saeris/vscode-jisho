import {
  expect,
  test,
  type FrameLocator,
  type Locator
} from "@playwright/test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { launchVSCode, type Launched } from "./launch";
import { runCommand } from "./webview";

/**
 * Dictionary hovers in VS Code's built-in Markdown preview.
 *
 * Needs the real preview: whether it loads our script, passes the hovers through its renderer and lets the page read them is decided by VS Code, its CSP included, and no unit test can see any of that.
 */
test.describe.configure({ mode: "serial" });

const FIXTURE = "notes.md";
const TEXT =
  "# 日記\n\n昨日は**本**を読みました。\n\n<p id='ruby'><ruby>食<rt>た</rt></ruby>べる</p>\n";

let vscode: Launched | undefined;
const app = (): Launched => {
  if (!vscode) throw new Error("VS Code was not launched");
  return vscode;
};

const preview = (): FrameLocator =>
  app()
    .window.locator("iframe.webview")
    .first()
    .contentFrame()
    .frameLocator("#active-frame");

/** Point at one character of a block, by its text, and wait for the card. */
const pointAt = async (block: Locator, character: string): Promise<Locator> => {
  const card = preview().locator("#vscode-jisho-card .card");
  const spot = await block.evaluate((element, wanted) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const at = walker.currentNode.textContent?.indexOf(wanted) ?? -1;
      if (at === -1) continue;
      const range = new Range();
      range.setStart(walker.currentNode, at);
      range.setEnd(walker.currentNode, at + 1);
      const word = range.getBoundingClientRect();
      const own = element.getBoundingClientRect();
      return {
        x: word.x + word.width / 2 - own.x,
        y: word.y + word.height / 2 - own.y
      };
    }
    throw new Error(`no ${wanted} here`);
  }, character);
  await block.hover({ position: spot });
  await expect(card).toBeVisible();
  return card;
};

test.beforeAll(async () => {
  // The preview is itself a built-in extension.
  vscode = await launchVSCode({}, { builtinExtensions: true });
  const win = app().window;
  writeFileSync(join(app().workspaceDir, FIXTURE), TEXT, "utf8");
  const row = win
    .locator(".quick-input-list .monaco-list-row")
    .filter({ hasText: FIXTURE })
    .first();
  await expect(async () => {
    await win.keyboard.press("Escape");
    await win.locator(".editor-group-container").first().click();
    await win.keyboard.press("ControlOrMeta+P");
    await win.keyboard.type(FIXTURE);
    await row.click({ force: true, timeout: 5000 });
    await win.locator(".view-line").first().waitFor({ timeout: 5000 });
  }).toPass({ timeout: 60_000 });
  await win.locator(".view-line").first().click();
  await win.keyboard.press("ControlOrMeta+Shift+V");
  // The hovers arrive with the second render.
  await expect(preview().locator("#vscode-jisho-hovers")).toHaveAttribute(
    "data-hovers",
    /食べる/,
    { timeout: 30_000 }
  );
});

test.afterAll(async () => {
  await vscode?.close();
});

test("pointing at a word shows its definition", async () => {
  // WHY: the feature. 本 is bold, so its run also crosses markup.
  const card = await pointAt(preview().locator("p").first(), "本");
  await expect(card).toContainText("book");
});

test("pointing at a conjugation explains it, as in the editor", async () => {
  // WHY: the preview must answer per character. ました is 〜ます and 〜た, not another definition of 読む.
  const block = preview().locator("p").first();
  await expect(await pointAt(block, "読")).toContainText("to read");
  await expect(await pointAt(block, "ま")).toContainText("〜ます");
});

test("a word with furigana is found whole", async () => {
  // WHY: the reading sits inside the word in the DOM, and 食 alone is a different entry.
  const card = await pointAt(preview().locator("#ruby"), "食");
  await expect(card).toContainText("to eat");
  await app().window.screenshot({
    path: "test-results/shots/markdown-preview-hover.png"
  });
});

test("the card stays open while the pointer moves along its word", async () => {
  // WHY: it closed at every move outside itself, so it blinked under a hand that is never quite still.
  const block = preview().locator("#ruby");
  const card = await pointAt(block, "べ");
  await card.evaluate((element) => {
    new MutationObserver(() => {
      if (element.hasAttribute("hidden")) element.dataset.closed = "yes";
    }).observe(element, { attributeFilter: ["hidden"] });
  });
  await pointAt(block, "る");
  await app().window.waitForTimeout(500);
  await expect(card).toBeVisible();
  expect(await card.getAttribute("data-closed")).toBeNull();
});

test("the card's link opens the word in the panel", async () => {
  // WHY: the preview blocks command links, so this one goes through the URI handler. VS Code asks first.
  const card = await pointAt(preview().locator("#ruby"), "食");
  await card.getByRole("link", { name: "Open in Jisho" }).click();
  const win = app().window;
  await win
    .locator(".monaco-dialog-box")
    .getByRole("button", { name: "Open", exact: true })
    .click();
  // Neither frame names its extension, so the panel is the frame with the search box.
  await expect(async () => {
    const texts = await Promise.all(
      win.frames().map(async (frame) =>
        frame
          .getByRole("searchbox")
          .allTextContents()
          .catch(() => [])
      )
    );
    expect(texts.flat().map((text) => text.trim())).toContain("食べる");
  }).toPass({ timeout: 20_000 });
});

test("the toggle command turns the preview's hovers off and on", async () => {
  // WHY: the hovers cost lookups and page reloads, so a reader must be able to be rid of them. Off must remove them from an open preview, and on must bring them back.
  const win = app().window;
  const data = preview().locator("#vscode-jisho-hovers");
  const toggle = async (): Promise<void> =>
    runCommand(win, "Toggle Hovers in Markdown Preview");
  // Keystrokes for the palette die inside a webview, and the last test left the focus in one.
  await win.getByRole("tab", { name: /^Explorer/ }).click();
  await toggle();
  await expect(data).toHaveCount(0);
  await toggle();
  await expect(data).toHaveAttribute("data-hovers", /食べる/);
});
