import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const quint = JSON.parse(readFileSync("public/data/library-lending.quint.json", "utf-8")) as {
  states: { id: string; values: Record<string, string> }[];
};
const allLoaned = quint.states.find((s) => !s.values.status!.includes("Available"))!;
const initial = quint.states[0]!;

const detail = (page: Page) => page.getByRole("complementary", { name: "Details" });
const node = (page: Page, id: string) => page.locator(`g.node[data-id="${id}"]`);

test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

test("structure view: select a signature, follow references, go back", async ({ page }) => {
  await expect(page.locator("g.node")).toHaveCount(4);
  await node(page, "sig:Copy").click();
  await expect(detail(page).getByRole("heading", { name: "Copy" })).toBeVisible();
  await expect(node(page, "sig:Copy")).toHaveClass(/selected/);
  await expect(detail(page)).toContainText("builtin extractor");

  await detail(page).getByRole("button", { name: "Loan.copy: one Copy" }).click();
  await expect(detail(page).getByRole("heading", { name: "Loan.copy" })).toBeVisible();
  await expect(detail(page)).toContainText("each Loan relates to one Copy");

  await page.getByRole("button", { name: "← Back" }).click();
  await expect(detail(page).getByRole("heading", { name: "Copy" })).toBeVisible();
});

test("structure view: constraint source and bounded-check outcomes are distinguished", async ({ page }) => {
  await page.getByRole("navigation", { name: "Alloy elements" }).getByRole("button", { name: "fact NoDuplicateLoan" }).click();
  await expect(detail(page).locator(".source pre")).toContainText("all c: Copy | lone l: Loan | l.copy = c");
  await detail(page).getByRole("button", { name: "Show whole file" }).click();
  await expect(detail(page).locator(".source pre .in-span")).toHaveCount(3);

  const commands = page.getByRole("navigation", { name: "Alloy elements" });
  await commands.getByRole("button", { name: "check NoDoubleLending for 4" }).click();
  await expect(detail(page).locator(".detail-header")).toContainText("no counterexample within scope");
  await commands.getByRole("button", { name: "check AtMostOneCopyPerMember for 3" }).click();
  await expect(detail(page).locator(".detail-header")).toContainText("counterexample found");
  await expect(detail(page).locator(".detail-header")).toContainText("as expected");
  await expect(detail(page).getByRole("heading", { name: /Counterexample/ })).toBeVisible();
});

test("state view: observed transitions, and unobserved actions are not called disabled", async ({ page }) => {
  await page.getByRole("tab", { name: "State transitions (Quint)" }).click();
  await expect(page.locator("g.node")).toHaveCount(quint.states.length);

  await node(page, initial.id).click();
  await expect(detail(page)).toContainText("initial");
  await expect(detail(page).locator("li", { hasText: "executable (observed)" })).toHaveText(/^borrow/);

  await node(page, allLoaned.id).click();
  const borrow = detail(page).locator("li", { hasText: "not observed" });
  await expect(borrow).toContainText("borrow");
  await expect(borrow).toContainText("not observed — unknown");
  await expect(detail(page)).not.toContainText(/disabled|impossible|not executable/i);

  await detail(page).getByRole("button", { name: /^returnCopy/ }).first().click();
  await expect(detail(page).locator(".kind")).toHaveText("observed transition");
  await expect(page.locator("g.edge.selected")).toHaveCount(1);
});

test("cross-view correspondence is marked unverified and navigates to the other view", async ({ page }) => {
  await page.getByRole("tab", { name: "State transitions (Quint)" }).click();
  await page.getByRole("navigation", { name: "Quint elements" }).getByRole("button", { name: "borrow", exact: true }).click();
  await expect(detail(page)).toContainText("manual · unverified");
  await detail(page).getByRole("button", { name: "alloy: pred:available" }).click();
  await expect(page.getByRole("tab", { name: "Structure (Alloy)" })).toHaveAttribute("aria-selected", "true");
  await expect(detail(page).getByRole("heading", { name: "available" })).toBeVisible();
});

test("graph zoom and pan change the viewport", async ({ page }) => {
  const viewport = page.locator(".graph svg > g");
  const before = await viewport.getAttribute("transform");
  await page.getByRole("button", { name: "Zoom in" }).click();
  const zoomed = await viewport.getAttribute("transform");
  expect(zoomed).not.toBe(before);
  const box = (await page.locator(".graph svg").boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + box.height - 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + box.height - 60, { steps: 5 });
  await page.mouse.up();
  expect(await viewport.getAttribute("transform")).not.toBe(zoomed);
});

test("load failures are shown instead of a blank page", async ({ page }) => {
  await page.route("**/data/manifest.json", (r) => r.fulfill({ status: 500, body: "" }));
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Could not load the model manifest");

  await page.unroute("**/data/manifest.json");
  await page.route("**/data/library-lending.quint.json", (r) => r.fulfill({ status: 200, body: '{"kind":"quint"}' }));
  await page.reload();
  await page.getByRole("tab", { name: "State transitions (Quint)" }).click();
  await expect(page.getByRole("alert")).toContainText("does not match the Quint view contract");
  await page.getByRole("tab", { name: "Structure (Alloy)" }).click();
  await expect(page.locator("g.node")).toHaveCount(4);
});
