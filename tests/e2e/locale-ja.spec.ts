import { expect, test } from "@playwright/test";

// Runs against a build made with VITE_LOCALE=ja.
test("a Japanese build shows the UI and generator notes in Japanese", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  await expect(page.getByRole("tab", { name: "構造（Alloy）" })).toHaveAttribute("aria-selected", "true");

  const detail = page.getByRole("complementary", { name: "詳細" });
  await expect(detail.getByRole("heading", { name: "Library lending — 構造" })).toBeVisible();
  await expect(detail).toContainText("コマンドの結果は、記載したスコープ内でのみ成り立つ。");

  await page.getByRole("tab", { name: "状態遷移（Quint）" }).click();
  await page.locator("g.node").first().click();
  await expect(detail.locator(".kind")).toHaveText("観測された状態");
  await expect(detail).toContainText("実行可能（観測済み）");
  await expect(page.getByRole("button", { name: "← 戻る" })).toBeEnabled();
});
