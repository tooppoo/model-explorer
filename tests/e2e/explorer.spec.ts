import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";

const quint = JSON.parse(readFileSync("public/data/library-lending.quint.json", "utf-8")) as {
  states: { id: string; label: string; labelLines: string[]; values: Record<string, string> }[];
  transitions: { id: string; from: string; to: string }[];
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
  await expect(detail(page).getByRole("heading", { name: "蔵書", exact: true })).toBeVisible();
  await expect(node(page, "sig:Copy")).toHaveClass(/selected/);
  await expect(detail(page).locator(".detail-header .identifier")).toHaveText("Copy");
  await expect(detail(page).locator(".detail-header")).toContainText("tool output");
  await expect(detail(page).getByRole("button", { name: "pred 貸出可能" })).toBeVisible();

  await detail(page).getByRole("button", { name: "貸出.貸出中の蔵書: one 蔵書" }).click();
  await expect(detail(page).getByRole("heading", { name: "貸出.貸出中の蔵書" })).toBeVisible();
  await expect(detail(page)).toContainText("each 貸出 relates to one 蔵書");

  await page.getByRole("button", { name: "← Back" }).click();
  await expect(detail(page).getByRole("heading", { name: "蔵書", exact: true })).toBeVisible();
});

test("structure view: constraint source and bounded-check outcomes are distinguished", async ({ page }) => {
  await page.getByRole("navigation", { name: "Alloy elements" }).getByRole("button", { name: "fact 同じ蔵書の二重貸出はない" }).click();
  await expect(detail(page).locator(".source pre")).toContainText("all c: Copy | lone l: Loan | l.copy = c");
  await detail(page).getByRole("button", { name: "Show whole file" }).click();
  await expect(detail(page).locator(".source pre .in-span")).toHaveCount(3);

  const commands = page.getByRole("navigation", { name: "Alloy elements" });
  await commands.getByRole("button", { name: "二重貸出がないことを確認" }).click();
  await expect(detail(page).locator(".detail-header")).toContainText("no counterexample within scope");
  await commands.getByRole("button", { name: "1 人 1 冊までを確認（反例が出る想定）" }).click();
  await expect(detail(page).locator(".detail-header")).toContainText("counterexample found");
  await expect(detail(page).locator(".detail-header")).toContainText("as expected");
  await expect(detail(page).getByRole("heading", { name: /Counterexample/ })).toBeVisible();
  await expect(detail(page).locator("table.instance")).toContainText("貸出$0.借り手");
  await expect(detail(page).locator(".detail-header .identifier")).toHaveText("check AtMostOneCopyPerMember for 3");
});

test("state view: observed transitions, and unobserved actions are not called disabled", async ({ page }) => {
  await page.getByRole("tab", { name: "State transitions (Quint)" }).click();
  await expect(page.locator("g.node")).toHaveCount(quint.states.length);

  // An oversized graph opens centred on its initial state.
  await node(page, initial.id).click();
  await expect(detail(page)).toContainText("initial");
  await expect(detail(page).locator("li", { hasText: "executable (observed)" })).toHaveText(/^借りる/);

  // Selected from the list, a state outside the canvas is brought into view.
  await page.getByRole("navigation", { name: "Quint elements" }).getByRole("button", { name: allLoaned.labelLines.join(" "), exact: true }).click();
  await expect(node(page, allLoaned.id)).toHaveClass(/selected/);
  await expect(node(page, allLoaned.id)).toBeInViewport();
  const canvas = (await page.locator(".graph svg").boundingBox())!;
  const shownAt = (await node(page, allLoaned.id).boundingBox())!;
  expect(shownAt.x).toBeGreaterThanOrEqual(canvas.x);
  expect(shownAt.x + shownAt.width).toBeLessThanOrEqual(canvas.x + canvas.width);
  const borrow = detail(page).locator("li", { hasText: "not observed" });
  await expect(borrow).toContainText("借りる");
  await expect(borrow).toContainText("not observed — unknown");
  await expect(detail(page)).not.toContainText(/disabled|impossible|not executable/i);

  await detail(page).getByRole("button", { name: /^返す/ }).first().click();
  await expect(detail(page).locator(".kind")).toHaveText("observed transition");
  await expect(page.locator("g.edge.selected")).toHaveCount(1);
});

test("cross-view correspondence is marked unverified and navigates to the other view", async ({ page }) => {
  await page.getByRole("tab", { name: "State transitions (Quint)" }).click();
  await page.getByRole("navigation", { name: "Quint elements" }).getByRole("button", { name: "借りる", exact: true }).click();
  await expect(detail(page)).toContainText("manual · unverified");
  await detail(page).getByRole("button", { name: "alloy: pred:available" }).click();
  await expect(page.getByRole("tab", { name: "Structure (Alloy)" })).toHaveAttribute("aria-selected", "true");
  await expect(detail(page).getByRole("heading", { name: "貸出可能", exact: true })).toBeVisible();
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
  await expect(page.getByRole("alert")).toContainText("Could not load the project list");

  await page.unroute("**/data/manifest.json");
  await page.route("**/data/library-lending.quint.json", (r) => r.fulfill({ status: 200, body: '{"kind":"quint"}' }));
  await page.reload();
  await page.getByRole("tab", { name: "State transitions (Quint)" }).click();
  await expect(page.getByRole("alert")).toContainText("does not match the Quint view contract");
  await page.getByRole("tab", { name: "Structure (Alloy)" }).click();
  await expect(page.locator("g.node")).toHaveCount(4);
});

test("browser back and forward move through selections, and the URL restores them", async ({ page }) => {
  await node(page, "sig:Copy").click();
  await node(page, "sig:Loan").click();
  await expect(page).toHaveURL(/#project=library-lending&view=alloy&sel=sig%3ALoan$/);

  await page.goBack();
  await expect(detail(page).getByRole("heading", { name: "蔵書", exact: true })).toBeVisible();
  await page.goForward();
  await expect(detail(page).getByRole("heading", { name: "貸出", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "← Back" }).click();
  await expect(detail(page).getByRole("heading", { name: "蔵書", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Forward →" }).click();
  await expect(detail(page).getByRole("heading", { name: "貸出", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Forward →" })).toBeDisabled();

  await page.getByRole("tab", { name: "State transitions (Quint)" }).click();
  await node(page, initial.id).click();
  await page.reload();
  await expect(page.getByRole("tab", { name: "State transitions (Quint)" })).toHaveAttribute("aria-selected", "true");
  await expect(node(page, initial.id)).toHaveClass(/selected/);
  await page.goBack();
  await expect(page.locator("g.node.selected")).toHaveCount(0);
  await page.goBack();
  await expect(detail(page).getByRole("heading", { name: "貸出", exact: true })).toBeVisible();
});

test("a shared URL opens its selection, and an unknown id falls back to the overview", async ({ page }) => {
  // Opened as a new document, not as a hash change inside the page that is already open.
  await page.goto("about:blank");
  await page.goto(`/#view=quint&sel=${encodeURIComponent(allLoaned.id)}`);
  await expect(node(page, allLoaned.id)).toHaveClass(/selected/);
  await expect(page.getByRole("button", { name: "← Back" })).toBeDisabled();

  await page.goto("/#view=alloy&sel=sig%3ANoSuchThing");
  await expect(page.locator("g.node.selected")).toHaveCount(0);
  await expect(detail(page)).toContainText("Whole source");
});

test("the detail pane is resized by dragging or the keyboard, and keeps its width across views", async ({ page }) => {
  const splitter = page.getByRole("separator", { name: "Resize the detail pane" });
  const width = async () => (await detail(page).boundingBox())!.width;
  expect(await width()).toBe(440);

  const box = (await splitter.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 160, box.y + 200, { steps: 5 });
  await page.mouse.up();
  expect(await width()).toBeGreaterThan(590);
  await expect(splitter).toHaveAttribute("aria-valuenow", String(Math.round(await width())));

  await page.getByRole("tab", { name: "State transitions (Quint)" }).click();
  expect(await width()).toBeGreaterThan(590);

  await splitter.dblclick();
  expect(await width()).toBe(440);
  await splitter.focus();
  await page.keyboard.press("ArrowLeft");
  expect(await width()).toBe(464);
  const moved = (await splitter.boundingBox())!;
  await page.mouse.move(moved.x + moved.width / 2, moved.y + 200);
  await page.mouse.down();
  await page.mouse.move(page.viewportSize()!.width - 2, box.y + 200, { steps: 3 });
  await page.mouse.up();
  expect(await width()).toBe(320);
});

test("the element list is resized like the detail pane, from its right edge", async ({ page }) => {
  const splitter = page.getByRole("separator", { name: "Resize the element list" });
  const sidebar = page.locator("nav.sidebar");
  const width = async () => (await sidebar.boundingBox())!.width;
  expect(await width()).toBe(280);

  const box = (await splitter.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + 200, { steps: 5 });
  await page.mouse.up();
  expect(await width()).toBeGreaterThan(390);
  await expect(splitter).toHaveAttribute("aria-valuenow", String(Math.round(await width())));

  await page.getByRole("tab", { name: "State transitions (Quint)" }).click();
  expect(await width()).toBeGreaterThan(390);
  expect((await detail(page).boundingBox())!.width).toBe(440);

  await splitter.dblclick();
  expect(await width()).toBe(280);
  await splitter.focus();
  await page.keyboard.press("ArrowRight");
  expect(await width()).toBe(304);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  expect(await width()).toBe(256);
  const moved = (await splitter.boundingBox())!;
  await page.mouse.move(moved.x + moved.width / 2, moved.y + 200);
  await page.mouse.down();
  await page.mouse.move(2, box.y + 200, { steps: 3 });
  await page.mouse.up();
  expect(await width()).toBe(200);
});

test("observed transitions are tables with a line per state entry and argument, never wrapped", async ({ page }) => {
  await page.getByRole("tab", { name: "State transitions (Quint)" }).click();
  const table = async (heading: string, columns: string[]) => {
    const found = detail(page).locator("h3", { hasText: heading }).locator("+ .table-scroll table");
    await expect(found.locator("th")).toHaveText(columns);
    expect(await found.locator("tbody tr").count()).toBeGreaterThan(0);
    // Each given line takes exactly one rendered line: its text has one top edge, however wide the pane is.
    const rendered = await found.locator("td").evaluateAll((cells) =>
      cells.map((cell) => {
        const tops = new Set<number>();
        const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
        for (let text = walker.nextNode(); text; text = walker.nextNode()) {
          const range = document.createRange();
          range.selectNodeContents(text);
          for (const r of range.getClientRects()) if (r.width > 0) tops.add(Math.round(r.top));
        }
        return { tops: tops.size, lines: cell.querySelectorAll(".line").length };
      }),
    );
    for (const cell of rendered) {
      expect(cell.lines).toBeGreaterThan(0);
      expect(cell.tops).toBe(cell.lines);
    }
    // Neighbouring columns are told apart by a rule between them and space on both sides of it.
    const gaps = await found.locator("tbody tr").first().locator("td").evaluateAll((cells) =>
      cells.slice(1).map((cell, i) => {
        const text = (c: Element) => {
          const range = document.createRange();
          range.selectNodeContents(c);
          return range.getBoundingClientRect();
        };
        return {
          rule: getComputedStyle(cell).borderLeftStyle !== "none" && Number.parseFloat(getComputedStyle(cell).borderLeftWidth) > 0,
          before: cell.getBoundingClientRect().left - text(cells[i]!).right,
          after: text(cell).left - cell.getBoundingClientRect().left,
        };
      }),
    );
    for (const g of gaps) {
      expect(g.rule).toBe(true);
      expect(g.before).toBeGreaterThanOrEqual(10);
      expect(g.after).toBeGreaterThanOrEqual(10);
    }
    return found;
  };
  const lines = (cell: Locator) => cell.locator(".line").allTextContents();
  const stateLines = quint.states.map((s) => JSON.stringify(s.labelLines));

  await page.getByRole("navigation", { name: "Quint elements" }).getByRole("button", { name: allLoaned.labelLines.join(" "), exact: true }).click();
  // Both directions read from, action, to; the selected state is "self" in the from or to column.
  const next = await table("Observed next states", ["From", "Action", "To"]);
  const back = next.locator("tbody tr").first().locator("td");
  expect(await lines(back.nth(0))).toEqual(["self"]);
  await back.nth(0).getByRole("button", { name: "self" }).click();
  await expect(detail(page).getByRole("heading", { name: allLoaned.label, exact: true })).toBeVisible();
  expect(await lines(back.nth(1))).toEqual(["返す", expect.stringMatching(/^蔵書="蔵書\d"$/)]);
  expect(stateLines).toContain(JSON.stringify(await lines(back.nth(2))));
  const previous = await table("Observed previous states", ["From", "Action", "To"]);
  const row = previous.locator("tbody tr").first().locator("td");
  expect(await lines(row.nth(0))).toEqual([expect.stringMatching(/^蔵書1: /), expect.stringMatching(/^蔵書2: /)]);
  expect(await lines(row.nth(1))).toEqual(["借りる", expect.stringMatching(/^蔵書="蔵書\d"$/), expect.stringMatching(/^会員="会員\d"$/)]);
  expect(await lines(row.nth(2))).toEqual(["self"]);
  await row.nth(1).getByRole("button").click();
  await expect(detail(page).locator(".kind")).toHaveText("observed transition");

  await page.getByRole("navigation", { name: "Quint elements" }).getByRole("button", { name: "借りる", exact: true }).click();
  const all = await table("Observed transitions", ["From", "Arguments", "To"]);
  const first = all.locator("tbody tr").first().locator("td");
  expect(await lines(first.nth(1))).toEqual([expect.stringMatching(/^蔵書="蔵書\d"$/), expect.stringMatching(/^会員="会員\d"$/)]);
  expect(stateLines).toContain(JSON.stringify(await lines(first.nth(0))));
  expect(stateLines).toContain(JSON.stringify(await lines(first.nth(2))));
});

test("a long transition table scrolls inside itself, under its column headings", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 500 });
  await page.goto("/#view=quint&sel=action%3Aborrow");
  const scroller = detail(page).locator(".table-scroll");
  const headings = scroller.locator("th");
  await expect(headings).toHaveText(["From", "Arguments", "To"]);
  await scroller.scrollIntoViewIfNeeded();
  const pane = await detail(page).evaluate((e) => e.scrollTop);

  await scroller.hover();
  await page.mouse.wheel(0, 5000);
  await expect(scroller.locator("tbody tr").last()).toBeInViewport();
  expect(await scroller.evaluate((e) => e.scrollTop)).toBeGreaterThan(0);
  expect(await detail(page).evaluate((e) => e.scrollTop)).toBe(pane);
  // Each heading is still at the top of the table and not covered by a row.
  const onTop = await headings.evaluateAll((all) =>
    all.map((th) => {
      const box = th.getBoundingClientRect();
      const table = th.closest(".table-scroll")!.getBoundingClientRect();
      return Math.abs(box.top - table.top) < 2 && document.elementFromPoint(Math.min(box.left + 2, table.right - 2), box.top + box.height / 2)?.closest("th") === th;
    }),
  );
  expect(onTop).toEqual([true, true, true]);
});

test("a transition shows the states at its ends with a line per state entry", async ({ page }) => {
  const transition = quint.transitions[0]!;
  await page.goto(`/#view=quint&sel=${encodeURIComponent(transition.id)}`);
  for (const [label, end] of [["from", transition.from], ["to", transition.to]] as const) {
    const value = detail(page).locator(".field", { has: page.getByText(label, { exact: true }) }).locator("dd");
    const entries = quint.states.find((s) => s.id === end)!.labelLines;
    expect(entries.length).toBeGreaterThan(1);
    await expect(value).toBeVisible();
    // innerText breaks where the page does.
    expect((await value.innerText()).split("\n")).toEqual(entries);
  }
});

test("each observed state in the list is a box with a line per entry, linked with its node in both directions", async ({ page }) => {
  await page.goto("/#view=quint");
  const states = page.locator(".list-section", { has: page.getByRole("heading", { name: "Observed states" }) }).getByRole("button");
  await expect(states).toHaveCount(quint.states.length);
  expect((await states.allInnerTexts()).map((text) => text.split("\n"))).toEqual(quint.states.map((s) => s.labelLines));
  const boxes = await states.evaluateAll((all) => all.map((e) => ({ border: Number.parseFloat(getComputedStyle(e).borderTopWidth), top: e.getBoundingClientRect().top, bottom: e.getBoundingClientRect().bottom })));
  for (const [i, box] of boxes.entries()) {
    expect(box.border).toBeGreaterThan(0);
    if (i > 0) expect(box.top).toBeGreaterThan(boxes[i - 1]!.bottom);
  }

  const last = quint.states.at(-1)!;
  await states.last().click();
  await expect(page.locator(`g.node[data-id="${last.id}"]`)).toHaveClass(/selected/);
  await expect(page.locator(`g.node[data-id="${last.id}"]`)).toBeInViewport();

  await page.locator(".sidebar").evaluate((e) => e.scrollTo(0, 0));
  await page.setViewportSize({ width: 1440, height: 500 });
  await page.getByRole("button", { name: "Fit" }).click();
  await expect(states.first()).not.toBeInViewport();
  await page.locator(`g.node[data-id="${initial.id}"]`).click();
  await expect(states.first()).toHaveAttribute("aria-current", "true");
  await expect(states.first()).toBeInViewport({ ratio: 1 });
});

test("the view tabs sit right under the app title", async ({ page }) => {
  const title = (await page.getByRole("heading", { name: "Model Explorer" }).boundingBox())!;
  const tabs = (await page.getByRole("tablist").boundingBox())!;
  expect(tabs.y).toBeGreaterThanOrEqual(title.y + title.height);
  expect(tabs.y - (title.y + title.height)).toBeLessThan(16);
  expect(Math.abs(tabs.x - title.x)).toBeLessThan(4);
});
