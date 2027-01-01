import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const quint = JSON.parse(readFileSync("public/data/rhizome-association.quint.json", "utf-8")) as {
  transitions: { id: string; from: string; to: string; args: Record<string, string> }[];
};

// rhizome's own specification (specs/association), opened as the second project.
const TITLE = "rhizome の関連付け";
const detail = (page: Page) => page.getByRole("complementary", { name: "Details" });
const alloyList = (page: Page) => page.getByRole("navigation", { name: "Alloy elements" });
const quintList = (page: Page) => page.getByRole("navigation", { name: "Quint elements" });

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("combobox", { name: "Project" }).selectOption(TITLE);
  await expect(page.locator('g.node[data-id="sig:Association"]')).toBeVisible();
});

test("structure, constraints and bounded outcomes can be read", async ({ page }) => {
  await page.locator('g.node[data-id="sig:Association"]').click();
  await expect(detail(page).getByRole("heading", { name: "関連付け", exact: true })).toBeVisible();
  await expect(detail(page)).toContainText("関連付け.左の端点: one 参照");

  await alloyList(page).getByRole("button", { name: "指す先のない端点を検出" }).click();
  await expect(detail(page).locator(".detail-header")).toContainText("as expected");
  await alloyList(page).getByRole("button", { name: "参照解決の一意性を確認" }).click();
  await expect(detail(page).locator(".detail-header")).toContainText("no counterexample within scope");
  await alloyList(page).getByRole("button", { name: "到達可能性は関連付けではない（反例が出る想定）" }).click();
  await expect(detail(page).getByRole("heading", { name: /Counterexample/ })).toBeVisible();
});

test("states, observed transitions and sampled invariants can be read", async ({ page }) => {
  await page.getByRole("tab", { name: "State transitions (Quint)" }).click();
  await quintList(page).getByRole("button", { name: "選択中の要素は解決する" }).click();
  await expect(detail(page).locator(".detail-header")).toContainText("no violation in 2000 samples");

  for (const action of [
    "モデルを読み込む",
    "モデルを読み込み、関連付けが陳腐化する",
    "モデルを読み込み、関連付けが有効に戻る",
    "関連付けを受け入れる",
    "関連付けを拒否する",
    "要素を選ぶ",
    "リンクを開く",
    "関連を辿る",
  ]) {
    await quintList(page).getByRole("button", { name: action, exact: true }).click();
    expect(await detail(page).locator("table.transitions tbody tr").count(), action).toBeGreaterThan(0);
  }
});

test("states are headed by the association's state, and every state of it is observed", async ({ page }) => {
  await page.getByRole("tab", { name: "State transitions (Quint)" }).click();
  await expect(page.locator("g.node").first()).toBeVisible();
  const headings = await page.locator("g.node .node-title").allTextContents();
  expect(new Set(headings.map((h) => /^\s*associations=([^\s(]+)/.exec(h)?.[1]))).toEqual(new Set(["未読込", "有効", "陳腐化", "拒否"]));
});

test("a wide column keeps its heading in view while the table scrolls sideways", async ({ page }) => {
  await page.getByRole("tab", { name: "State transitions (Quint)" }).click();
  await quintList(page).getByRole("button", { name: "モデルを読み込む", exact: true }).click();
  const scroller = detail(page).locator(".table-scroll");
  await scroller.evaluate((e) => e.scrollTo(150, 200));
  const shown = await scroller.evaluate((e) => {
    const range = document.createRange();
    range.selectNodeContents(e.querySelector("th")!);
    const [text, table] = [range.getBoundingClientRect(), e.getBoundingClientRect()];
    return { scrolled: e.scrollLeft, inside: text.left >= table.left && text.right <= table.right && Math.abs(text.top - table.top) < 12 };
  });
  expect(shown).toEqual({ scrolled: 150, inside: true });
});

test("a declared correspondence leads to the other view and back", async ({ page }) => {
  await alloyList(page).getByRole("button", { name: "pred 端点は解決する" }).click();
  await expect(detail(page)).toContainText("manual · unverified");
  await detail(page).getByRole("button", { name: "quint: action:acceptAssociations" }).click();
  await expect(detail(page).getByRole("heading", { name: "関連付けを受け入れる", exact: true })).toBeVisible();
  await detail(page).getByRole("button", { name: "alloy: pred:endpointsResolve" }).click();
  await expect(detail(page).getByRole("heading", { name: "端点は解決する", exact: true })).toBeVisible();
});

test("the URL keeps the project, and a selection never moves to another project's element", async ({ page }) => {
  await page.getByRole("tab", { name: "State transitions (Quint)" }).click();
  // Both projects declare action:init.
  await quintList(page).getByRole("button", { name: "初期化 (init)" }).click();
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Project" })).toHaveValue("rhizome-association");
  await expect(detail(page)).toContainText("何も読み込まれておらず、何も選択されていない。");

  await page.getByRole("combobox", { name: "Project" }).selectOption("図書館の貸出");
  await expect(detail(page).getByRole("heading", { name: "図書館の貸出 — state transitions" })).toBeVisible();
  await page.goBack();
  await expect(detail(page)).toContainText("何も読み込まれておらず、何も選択されていない。");
});

test("a shared link keeps its project when the listed order changes", async ({ page }) => {
  await page.goto("about:blank");
  await page.goto("/#view=quint&sel=action%3Ainit");
  await expect(page).toHaveURL(/#project=library-lending&view=quint&sel=action%3Ainit$/);
  const shared = page.url();

  await page.route("**/data/manifest.json", async (r) => {
    const response = await r.fetch();
    const manifest = (await response.json()) as { models: unknown[] };
    await r.fulfill({ response, json: { ...manifest, models: manifest.models.reverse() } });
  });
  await page.goto("about:blank");
  await page.goto("/");
  await expect(page.getByRole("combobox", { name: "Project" })).toHaveValue("rhizome-association");
  await page.goto("about:blank");
  await page.goto(shared);
  await expect(page.getByRole("combobox", { name: "Project" })).toHaveValue("library-lending");
});

test("a self-loop's label stays clear of every loop of its node, however long it is", async ({ page }) => {
  const loops = quint.transitions.filter((t) => t.from === t.to);
  const longest = loops.reduce((a, b) => (JSON.stringify(b.args).length > JSON.stringify(a.args).length ? b : a));
  const edge = (id: string) => page.locator(`g.edge[data-id="${id}"]`);
  await page.goto("about:blank");
  await page.goto(`/#project=rhizome-association&view=quint&sel=${encodeURIComponent(longest.from)}`);
  const label = (await edge(longest.id).locator("text").boundingBox())!;
  for (const loop of loops.filter((t) => t.from === longest.from)) {
    const line = (await edge(loop.id).locator(".edge-line").boundingBox())!;
    expect(label.x >= line.x + line.width || label.x + label.width <= line.x, loop.id).toBe(true);
  }
});

test("a link to an unknown project is reported and offers the known ones", async ({ page }) => {
  await page.goto("/#project=no-such-project&view=alloy&sel=sig%3ACopy");
  await expect(page.getByRole("alert")).toContainText("no-such-project");
  await expect(page.locator("g.node")).toHaveCount(0);
  await page.getByRole("alert").getByRole("button", { name: TITLE }).click();
  await expect(page.locator('g.node[data-id="sig:Association"]')).toBeVisible();
});

test("switching projects says it is loading until the data arrives", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/data/library-lending.*.json", async (r) => {
    await held;
    await r.continue();
  });
  await page.getByRole("combobox", { name: "Project" }).selectOption("図書館の貸出");
  await expect(page.getByText("Loading Alloy structure…")).toBeVisible();
  await expect(page.locator('g.node[data-id="sig:Association"]')).toHaveCount(0);
  release();
  await expect(page.locator('g.node[data-id="sig:Copy"]')).toBeVisible();
});
