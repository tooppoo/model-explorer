import { expect, test } from "@playwright/test";

// Runs against the Vite dev server, where Solid reports reactivity mistakes
// (e.g. STRICT_READ_UNTRACKED) as console warnings. Any warning or error fails.
test("browsing both views emits no Solid diagnostics or errors", async ({ page }) => {
  const messages: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "warning" || m.type() === "error") messages.push(`${m.type()}: ${m.text()}`);
  });
  page.on("pageerror", (e) => messages.push(`pageerror: ${e.message}`));

  await page.goto("/");
  const detail = page.getByRole("complementary", { name: "Details" });
  await page.locator('g.node[data-id="sig:Copy"]').click();
  await detail.getByRole("button", { name: "Loan.copy: one Copy" }).click();
  await page.getByRole("button", { name: "← Back" }).click();
  await page.getByRole("button", { name: "Forward →" }).click();
  await page.goBack();
  await page.getByRole("separator", { name: "Resize the detail pane" }).focus();
  await page.keyboard.press("ArrowLeft");
  await page.getByRole("navigation", { name: "Alloy elements" }).getByRole("button", { name: "check AtMostOneCopyPerMember for 3" }).click();
  await detail.getByRole("button", { name: "Show whole file" }).click();
  await page.getByRole("tab", { name: "State transitions (Quint)" }).click();
  await page.locator("g.node").first().click();
  await detail.getByRole("button", { name: /^borrow / }).first().click();
  await page.getByRole("navigation", { name: "Quint elements" }).getByRole("button", { name: "borrow", exact: true }).click();
  await detail.getByRole("button", { name: "alloy: pred:available" }).click();
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect(detail.getByRole("heading", { name: "available" })).toBeVisible();

  expect(messages).toEqual([]);
});
