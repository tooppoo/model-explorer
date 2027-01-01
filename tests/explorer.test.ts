import { readFileSync } from "node:fs";
import { createRoot, flush } from "solid-js";
import { describe, expect, it } from "vitest";
import {
  alloyAtom,
  alloyAtomField,
  alloyHighlight,
  identifierBeside,
  parameterName,
  shown,
  transitionArgs,
  transitionLabel,
  createExplorer,
  expectationMet,
  locationHash,
  parseLocationHash,
  quintHighlight,
  stateActivity,
  stateLabel,
  variablesSpan,
  type Explorer,
  type HistoryPort,
  type Location,
} from "../src/client/state/explorer";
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

describe("display names", () => {
  it("shows the @label name and keeps the identifier beside it", () => {
    const status = quint.variables.find((v) => v.id === "var:status")!;
    expect([shown(status), identifierBeside(status)]).toEqual(["貸出状態", "status"]);
    expect([shown({ name: "x", displayName: null }), identifierBeside({ name: "x", displayName: null })]).toEqual(["x", undefined]);
  });

  it("names transitions by the action's and parameters' display names", () => {
    const borrow = quint.transitions.find((x) => x.action === "action:borrow")!;
    expect(transitionLabel(quint, borrow)).toMatch(/^借りる 蔵書="蔵書\d" 会員="会員\d"$/);
    expect(transitionArgs(quint, borrow)).toEqual([expect.stringMatching(/^蔵書="蔵書\d"$/), expect.stringMatching(/^会員="会員\d"$/)]);
    expect(parameterName(quint, "action:borrow", "m")).toBe("会員");
    expect(parameterName(quint, "action:borrow", "zz")).toBe("zz");
  });

  it("shows Alloy atoms and their fields by display name, keeping the atom number", () => {
    expect(alloyAtom(alloy, "Copy$0")).toBe("蔵書$0");
    expect(alloyAtom(alloy, "Unknown$2")).toBe("Unknown$2");
    expect(alloyAtom(alloy, "Copy")).toBe("Copy");
    expect(alloyAtomField(alloy, "Loan$1", "copy")).toBe("貸出中の蔵書");
    expect(alloyAtomField(alloy, "Loan$1", "nothing")).toBe("nothing");
  });
});

describe("state naming and sources", () => {
  it("names states by their generated label and falls back to the id", () => {
    const initial = quint.states.find((s) => s.initial)!;
    expect(stateLabel(quint, initial.id)).toBe("蔵書1: 貸出可能 · 蔵書2: 貸出可能");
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

/** Session history in memory, behaving like the browser's: pushing drops the entries ahead. */
function memoryHistory(hash = "") {
  let entries: { hash: string; position: number | null }[] = [{ hash, position: null }];
  let at = 0;
  const listeners = new Set<(l: Location, position: number | null) => void>();
  const moveTo = (i: number) => {
    if (i < 0 || i >= entries.length) return;
    at = i;
    for (const f of listeners) f(parseLocationHash(entries[at]!.hash), entries[at]!.position);
  };
  const port: HistoryPort = {
    current: () => ({ location: parseLocationHash(entries[at]!.hash), position: entries[at]!.position }),
    push: (l, position) => {
      entries = [...entries.slice(0, at + 1), { hash: locationHash(l), position }];
      at += 1;
    },
    replace: (l, position) => {
      entries[at] = { hash: locationHash(l), position };
    },
    back: () => moveTo(at - 1),
    forward: () => moveTo(at + 1),
    listen: (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
  };
  return {
    port,
    url: () => entries[at]!.hash,
    /** The user types a hash into the address bar. */
    type: (h: string) => {
      entries = [...entries.slice(0, at + 1), { hash: h, position: null }];
      moveTo(at + 1);
    },
  };
}

describe("explorer navigation", () => {
  // Solid 2 applies writes on flush; each user action is its own event, so flush between actions.
  // Writes happen outside the owner, like event handlers in the app.
  const withExplorer = (body: (ex: Explorer, h: ReturnType<typeof memoryHistory>) => void, hash = "") => {
    const h = memoryHistory(hash);
    const { ex, dispose } = createRoot((dispose) => ({ ex: createExplorer(h.port), dispose }));
    try {
      flush();
      body(ex, h);
    } finally {
      dispose();
    }
  };
  const step = (f: () => void) => {
    f();
    flush();
  };

  it("keeps a selection per view and goes back across views", () => {
    withExplorer((ex) => {
      step(() => ex.select("sig:Copy"));
      step(() => ex.navigate("quint", "var:status"));
      expect([ex.view(), ex.selected("quint"), ex.selected("alloy")]).toEqual(["quint", "var:status", "sig:Copy"]);
      step(() => ex.back());
      expect([ex.view(), ex.selected("alloy")]).toEqual(["alloy", "sig:Copy"]);
      step(() => ex.back());
      expect([ex.selected("alloy"), ex.canGoBack()]).toEqual([null, false]);
    });
  });

  it("drops the selection when the project changes, since both projects may use the same element id", () => {
    withExplorer((ex, h) => {
      step(() => ex.navigate("quint", "action:init"));
      step(() => ex.switchView("alloy"));
      step(() => ex.switchProject("other"));
      expect([ex.project(), ex.view(), ex.selected("alloy"), ex.selected("quint")]).toEqual(["other", "alloy", null, null]);
      step(() => ex.navigate("quint", "action:init"));
      expect(h.url()).toBe("#project=other&view=quint&sel=action%3Ainit");
    });
  });

  it("goes back to the project an element was selected in", () => {
    withExplorer((ex) => {
      step(() => ex.select("sig:Copy"));
      step(() => ex.switchProject("other"));
      step(() => ex.back());
      expect([ex.project(), ex.selected("alloy")]).toEqual([null, "sig:Copy"]);
      step(() => ex.forward());
      expect([ex.project(), ex.selected("alloy")]).toEqual(["other", null]);
    });
  });

  it("names the first project in URLs that name none, without adding an entry or losing the selection", () => {
    withExplorer(
      (ex, h) => {
        step(() => ex.nameDefaultProject("first"));
        expect([ex.selected("quint"), ex.canGoBack(), h.url()]).toEqual(["action:init", false, "#project=first&view=quint&sel=action%3Ainit"]);
        step(() => ex.select("action:init"));
        expect(ex.canGoBack()).toBe(false);
        step(() => ex.switchView("alloy"));
        expect([ex.selected("quint"), h.url()]).toEqual(["action:init", "#project=first&view=alloy"]);
        step(() => h.type("#view=quint&sel=var%3Astatus"));
        expect(h.url()).toBe("#project=first&view=quint&sel=var%3Astatus");
      },
      "#view=quint&sel=action%3Ainit",
    );
  });

  it("does not record re-selecting the current element", () => {
    withExplorer((ex) => {
      step(() => ex.select("sig:Copy"));
      step(() => ex.select("sig:Copy"));
      step(() => ex.back());
      expect(ex.canGoBack()).toBe(false);
    });
  });

  it("goes forward again, until a new selection drops the entries ahead", () => {
    withExplorer((ex, h) => {
      step(() => ex.select("sig:Copy"));
      step(() => ex.select("sig:Loan"));
      step(() => ex.back());
      expect([ex.selected("alloy"), ex.canGoForward()]).toEqual(["sig:Copy", true]);
      step(() => ex.forward());
      expect([ex.selected("alloy"), ex.canGoForward(), h.url()]).toEqual(["sig:Loan", false, "#view=alloy&sel=sig%3ALoan"]);
      step(() => ex.select("sig:Book"));
      step(() => ex.back());
      step(() => ex.back());
      step(() => ex.select("rel:Loan.copy"));
      expect(ex.canGoForward()).toBe(false);
      step(() => ex.back());
      expect(ex.selected("alloy")).toBe("sig:Copy");
    });
  });

  it("opens the location in the URL and records it as the first entry", () => {
    withExplorer(
      (ex, h) => {
        expect([ex.view(), ex.selected("quint"), ex.canGoBack(), ex.canGoForward()]).toEqual(["quint", "state:2", false, false]);
        expect(h.url()).toBe("#view=quint&sel=state%3A2");
      },
      "#view=quint&sel=state%3A2",
    );
  });

  it("treats a typed hash as a new entry that back leaves", () => {
    withExplorer((ex, h) => {
      step(() => ex.select("sig:Copy"));
      step(() => h.type("#view=quint&sel=var%3Astatus"));
      expect([ex.view(), ex.selected("quint"), ex.canGoBack()]).toEqual(["quint", "var:status", true]);
      step(() => ex.back());
      expect([ex.view(), ex.selected("alloy")]).toEqual(["alloy", "sig:Copy"]);
    });
  });
});

describe("location hash", () => {
  it("round-trips any project, view and selection", () => {
    for (const l of [
      { project: null, view: "alloy", id: null },
      { project: null, view: "quint", id: "state:12" },
      { project: "library-lending", view: "alloy", id: "rel:Loan.copy" },
      { project: "a&b=c #d", view: "quint", id: "a&b=c #d" },
    ] as const) {
      expect(parseLocationHash(locationHash(l))).toEqual(l);
    }
  });

  it("falls back to the first view for a missing or unknown view", () => {
    expect(parseLocationHash("")).toEqual({ project: null, view: "alloy", id: null });
    expect(parseLocationHash("#view=other&sel=x")).toEqual({ project: null, view: "alloy", id: "x" });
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
