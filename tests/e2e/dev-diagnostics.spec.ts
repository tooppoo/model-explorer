import { expect, test } from "@playwright/test";

// Runs against the Vite dev server, where Solid reports reactivity mistakes
// (e.g. STRICT_READ_UNTRACKED) as console warnings. Any warning or error fails.
test("browsing both views and switching projects emits no Solid diagnostics or errors", async ({ page }) => {
  const messages: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "warning" || m.type() === "error") messages.push(`${m.type()}: ${m.text()}`);
  });
  page.on("pageerror", (e) => messages.push(`pageerror: ${e.message}`));

  await page.goto("/");
  const detail = page.getByRole("complementary", { name: "Details" });
  await page.locator('g.node[data-id="sig:Copy"]').click();
  await detail.getByRole("button", { name: "貸出.貸出中の蔵書: one 蔵書" }).click();
  await page.getByRole("button", { name: "← Back" }).click();
  await page.getByRole("button", { name: "Forward →" }).click();
  await page.goBack();
  await page.getByRole("separator", { name: "Resize the detail pane" }).focus();
  await page.keyboard.press("ArrowLeft");
  await page.getByRole("navigation", { name: "Alloy elements" }).getByRole("button", { name: "1 人 1 冊までを確認（反例が出る想定）" }).click();
  await detail.getByRole("button", { name: "Show whole file" }).click();
  await page.getByRole("tab", { name: "State transitions (Quint)" }).click();
  await page.locator("g.node").first().click();
  await detail.getByRole("button", { name: /^借りる / }).first().click();
  await page.getByRole("navigation", { name: "Quint elements" }).getByRole("button", { name: "借りる", exact: true }).click();
  await detail.getByRole("button", { name: "alloy: pred:available" }).click();
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect(detail.getByRole("heading", { name: "貸出可能", exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: "Project" }).selectOption("rhizome の関連付け");
  await page.locator('g.node[data-id="sig:Association"]').click();
  await expect(detail.getByRole("heading", { name: "関連付け", exact: true })).toBeVisible();

  expect(messages).toEqual([]);
});
