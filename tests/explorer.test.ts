import { readFileSync } from "node:fs";
import { createRoot, flush } from "solid-js";
import { describe, expect, it } from "vitest";
import { alloyHighlight, createExplorer, expectationMet, quintHighlight, stateActivity, stateLabel, variablesSpan } from "../src/client/state/explorer";
import { parseAlloyView, parseQuintView } from "../src/shared/validate";

const quint = parseQuintView(JSON.parse(readFileSync("public/data/library-lending.quint.json", "utf-8")));
const alloy = parseAlloyView(JSON.parse(readFileSync("public/data/library-lending.alloy.json", "utf-8")));
const name = (id: string) => quint.actions.find((a) => a.id === id)?.name;

describe("stateActivity", () => {
  it("separates observed actions from actions not observed in a state", () => {
    const allLoaned = quint.states.find((s) => !s.values.status!.includes("Available"))!;
    const activity = stateActivity(quint, allLoaned.id);
    expect(new Set(activity.outgoing.map((t) => name(t.action)))).toEqual(new Set(["returnCopy"]));
    expect(activity.notObserved.map((a) => a.name)).toEqual(["borrow"]);
    expect(activity.incoming.every((t) => t.to === allLoaned.id)).toBe(true);
  });

  it("never lists init or step as unobserved actions", () => {
    for (const s of quint.states) {
      expect(stateActivity(quint, s.id).notObserved.every((a) => a.role === "action")).toBe(true);
    }
  });
});

describe("highlighting", () => {
  it("highlights the elements a constraint mentions", () => {
    expect(alloyHighlight(alloy, "fact:NoDuplicateLoan")).toEqual(new Set(["sig:Copy", "sig:Loan", "field:Loan.copy"]));
  });

  it("highlights a check command through its assertion", () => {
    const cmd = alloy.commands.find((c) => c.target === "assert:NoDoubleLending")!;
    expect(alloyHighlight(alloy, cmd.id)).toEqual(new Set(["sig:Loan", "field:Loan.copy"]));
  });

  it("highlights every observed transition of an action with its endpoints", () => {
    const set = quintHighlight(quint, "action:borrow");
    for (const t of quint.transitions.filter((x) => x.action === "action:borrow")) {
      expect([set.has(t.id), set.has(t.from), set.has(t.to)]).toEqual([true, true, true]);
    }
    expect(quint.transitions.some((t) => t.action === "action:returnCopy" && set.has(t.id))).toBe(false);
  });
});

describe("state naming and sources", () => {
  it("names states by their generated label and falls back to the id", () => {
    const initial = quint.states.find((s) => s.initial)!;
    expect(stateLabel(quint, initial.id)).toBe("c1: Available · c2: Available");
    expect(stateLabel(quint, "state:999")).toBe("state:999");
  });

  it("covers every variable declaration with one source range", () => {
    const span = variablesSpan(quint)!;
    for (const v of quint.variables) {
      expect(span.startLine).toBeLessThanOrEqual(v.span.startLine);
      expect(span.endLine).toBeGreaterThanOrEqual(v.span.endLine);
    }
  });
});

describe("explorer navigation", () => {
  // Solid 2 applies writes on flush; each user action is its own event, so flush between actions.
  // Writes happen outside the owner, like event handlers in the app.
  const withExplorer = (body: (ex: ReturnType<typeof createExplorer>) => void) => {
    const { ex, dispose } = createRoot((dispose) => ({ ex: createExplorer(), dispose }));
    try {
      body(ex);
    } finally {
      dispose();
    }
  };

  it("keeps a selection per view and goes back across views", () => {
    withExplorer((ex) => {
      ex.select("sig:Copy");
      flush();
      ex.navigate("quint", "var:status");
      flush();
      expect([ex.view(), ex.selected("quint"), ex.selected("alloy")]).toEqual(["quint", "var:status", "sig:Copy"]);
      ex.back();
      flush();
      expect([ex.view(), ex.selected("alloy")]).toEqual(["alloy", "sig:Copy"]);
      ex.back();
      flush();
      expect([ex.selected("alloy"), ex.canGoBack()]).toEqual([null, false]);
    });
  });

  it("does not record re-selecting the current element", () => {
    withExplorer((ex) => {
      ex.select("sig:Copy");
      flush();
      ex.select("sig:Copy");
      flush();
      ex.back();
      flush();
      expect(ex.canGoBack()).toBe(false);
    });
  });
});

describe("expectationMet", () => {
  it("compares the outcome with the declared expect", () => {
    expect(expectationMet({ outcome: "counterexample-found", expect: 1 })).toBe(true);
    expect(expectationMet({ outcome: "counterexample-found", expect: 0 })).toBe(false);
    expect(expectationMet({ outcome: "no-instance-found", expect: 1 })).toBe(false);
    expect(expectationMet({ outcome: "no-counterexample-found", expect: 0 })).toBe(true);
    expect(expectationMet({ outcome: "instance-found", expect: null })).toBeNull();
  });
});
