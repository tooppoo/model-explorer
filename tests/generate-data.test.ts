// Generator logic: Alloy extraction (through Alloy's parser, so Java and Alloy from mise.toml are needed),
// comment labels, ITF rendering, state labels, and trace aggregation as properties.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildStateGraph,
  docAbove,
  extractAlloy as extract,
  formatItf,
  GenerationError,
  labelText,
  parseAlloy,
  stateLabeler,
  type ItfState,
} from "../scripts/generate-data.ts";

/** Run Alloy's parser on `src` and map it as the generator does. */
function extractAlloy(src: string) {
  const dir = mkdtempSync(join(tmpdir(), "generate-data-test-"));
  try {
    const path = join(dir, "m.als");
    writeFileSync(path, src);
    return extract("m.als", src, parseAlloy(path, "m.als"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function caught(run: () => unknown): GenerationError {
  try {
    run();
  } catch (e) {
    if (e instanceof GenerationError) return e;
    throw e;
  }
  throw new Error("expected a GenerationError");
}

// Each case starts the JVM and compiles AlloyStructure.java.
describe("Alloy extraction", { timeout: 120_000 }, () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("maps signatures, fields and multiplicities", () => {
    const out = extractAlloy(
      [
        "module m",
        "// People.",
        "abstract sig Person {}",
        "sig Member extends Person {",
        "  card, spare: lone Card,",
        "  friends: set Member,",
        "  home: Address",
        "}",
        "one sig Desk {}",
        "sig Card, Address {}",
        "",
      ].join("\n"),
    );
    const sigs = Object.fromEntries(out.signatures.map((s) => [s.name, s]));
    expect(Object.keys(sigs).sort()).toEqual(["Address", "Card", "Desk", "Member", "Person"]);
    expect(sigs.Person.abstract).toBe(true);
    expect(sigs.Person.description).toBe("People.");
    expect(sigs.Member.parent).toBe("sig:Person");
    expect(sigs.Member.span).toEqual({ startLine: 4, endLine: 8 });
    expect(sigs.Desk.multiplicity).toBe("one");
    expect(Object.fromEntries(out.relations.map((r) => [r.name, [r.from, r.to, r.multiplicity]]))).toEqual({
      card: ["sig:Member", "sig:Card", "lone"],
      spare: ["sig:Member", "sig:Card", "lone"],
      friends: ["sig:Member", "sig:Member", "set"],
      home: ["sig:Member", "sig:Address", "one"],
    });
    expect(new Set([...out.signatures, ...out.relations].map((x) => x.origin))).toEqual(new Set(["tool-output"]));
  });

  it("gives the fields of a multi-name signature to each name", () => {
    const out = extractAlloy("sig A, B { f: one C }\nsig C {}\n");
    expect(out.relations.map((r) => r.id)).toEqual(["field:A.f", "field:B.f"]);
  });

  it("maps paragraphs, their references and commands", () => {
    const out = extractAlloy(
      "sig A { f: one B }\nsig B {}\n" +
        "fact { all a: A | some a.f }\n" +
        "pred p[x: B] { no x }\n" +
        "assert q { all a: A | one a.f }\n" +
        "run p for 2 expect 1\ncheck q for 3 expect 0\nrun {} for 1\n",
    );
    expect(Object.fromEntries(out.paragraphs.map((p) => [p.id, p.references]))).toEqual({
      "fact:fact@L3": ["sig:A", "field:A.f"],
      "pred:p": ["sig:B"],
      "assert:q": ["sig:A", "field:A.f"],
    });
    expect(out.commands.map((c) => [c.kind, c.name, c.target, c.expect])).toEqual([
      ["run", "p", "pred:p", 1],
      ["check", "q", "assert:q", 0],
      ["run", "run$3", null, null],
    ]);
  });

  it("takes references from what the names resolve to", () => {
    const out = extractAlloy(
      "sig A { f: one C }\nsig B { f: one C }\nsig C {}\n" +
        // `a.f` is A's f, not B's; the parameter named B is not the signature B.
        "pred p[a: A, B: C] { some a.f and some B }\n" +
        "-- C is only mentioned in this comment.\n" +
        "assert q { all a: A | one a.f }\n",
    );
    expect(Object.fromEntries(out.paragraphs.map((p) => [p.id, p.references]))).toEqual({
      "pred:p": ["sig:A", "sig:C", "field:A.f"],
      "assert:q": ["sig:A", "field:A.f"],
    });
  });

  it("does not parse comment text", () => {
    const out = extractAlloy("/* sig Ghost {} */\n-- fun f: Int { 1 }\nsig Real {}\n");
    expect(out.signatures.map((s) => s.name)).toEqual(["Real"]);
  });

  it.each([
    ["sig A {}\nfun f: A { A }\n", 2],
    ["sig A { n: Int }\n", 1],
    ["sig A { r: A -> A }\n", 1],
    ["sig A {}\nsig B in A {}\n", 2],
    ["sig A {} { some A }\n", 1],
    ["open util/ordering[A]\nsig A {}\n", 1],
    ["sig A {}\nlet twice[x] = x + x\n", 2],
    ["enum Color { Red, Green }\n", 1],
    ["sig A {}\nvar sig B {}\n", 2],
    ["sig A {\n  var f: lone A\n}\n", 2],
  ])("stops at an unsupported construct with its line: %j", (src, line) => {
    const err = caught(() => extractAlloy(src));
    expect([err.code, err.path, err.line]).toEqual(["MODEL_UNSUPPORTED_CONSTRUCT", "m.als", line]);
  });

  it("stops at Alloy's line when Alloy rejects the model", () => {
    const err = caught(() => extractAlloy("sig A {}\nsig B { f: one Missing }\n"));
    expect([err.code, err.path, err.line]).toEqual(["TOOL_FAILED", "m.als", 2]);
    expect(err.message).toContain("Missing");
  });

  it("reports a missing Java as an environment error", () => {
    vi.stubEnv("PATH", "");
    const err = caught(() => extractAlloy("sig A {}\n"));
    expect([err.code, err.category]).toEqual(["TOOL_NOT_FOUND", "environment"]);
  });

  it("carries display names on Alloy declarations", () => {
    const out = extractAlloy(
      [
        "// @label 会員",
        "sig Member {",
        "  // @label 借りている本",
        "  holds: set Copy",
        "}",
        "sig Copy {}",
        "// @label 貸出可能",
        "pred free[c: Copy] { no holds.c }",
        "// @label 貸出可能な本がある",
        "run free for 2",
        "",
      ].join("\n"),
    );
    expect(out.signatures.map((s) => s.displayName)).toEqual(["会員", null]);
    expect(out.relations[0].displayName).toBe("借りている本");
    expect(out.paragraphs[0].displayName).toBe("貸出可能");
    expect(out.commands[0].displayName).toBe("貸出可能な本がある");
  });
});

describe("doc comments", () => {
  const doc = (src: string, line: number, members: string[] = []) => docAbove(src.split("\n"), line, ["///", "//"], "m.qnt", members);

  it("names the declaration and its members with @label lines", () => {
    const src = [
      "/// @label 貸出状態",
      "/// 本の貸出状態。",
      "/// @label Available = 貸出可能",
      "// @label Loaned = 貸出中",
      "type CopyStatus = Available | Loaned",
    ].join("\n");
    expect(doc(src, 5, ["Available", "Loaned"])).toEqual({
      description: "本の貸出状態。",
      displayName: "貸出状態",
      members: { Available: "貸出可能", Loaned: "貸出中" },
    });
  });

  it("allows spaces, and equals signs after the member, in a label", () => {
    const d = doc("// @label 貸出 状態\n// @label m = 会員 = 借り手\naction a(m: str): bool = true\n", 3, ["m"]);
    expect([d.displayName, d.members]).toEqual(["貸出 状態", { m: "会員 = 借り手" }]);
  });

  it("uses the comment as the description when there are no labels", () => {
    expect(doc("// Lending status.\nvar status: int\n", 2)).toEqual({ description: "Lending status.", displayName: null, members: {} });
    expect(doc("var status: int\n", 1)).toEqual({ description: null, displayName: null, members: {} });
  });

  it("reads Alloy comment markers", () => {
    expect(docAbove(["-- @label 会員", "// A member.", "sig Member {}"], 3, ["//", "--"], "m.als")).toEqual({
      description: "A member.",
      displayName: "会員",
      members: {},
    });
  });

  it.each([
    ["// @label\nvar x: int\n", 2, [], 1],
    ["// @label X\n// @label Y\nvar x: int\n", 3, [], 2],
    ["// @label Lent = 貸出中\ntype S = A | B\n", 2, ["A", "B"], 1],
    ["// @label A = 一\n// @label A = 二\ntype S = A | B\n", 3, ["A", "B"], 2],
  ])("stops at an invalid label's line: %j", (src, line, members, badLine) => {
    const err = caught(() => doc(src, line, members));
    expect([err.code, err.line]).toEqual(["MODEL_INVALID_LABEL", badLine]);
  });
});

const unit = { "#tup": [] };
const variant = (tag: string) => ({ tag, value: unit });

describe("ITF rendering", () => {
  it("renders values in Quint-like syntax", () => {
    expect(formatItf({ "#map": [["c2", variant("Loaned")], ["c1", variant("Available")]] })).toBe('Map("c1" -> Available, "c2" -> Loaned)');
    expect(formatItf({ "#set": [{ "#bigint": "2" }, { "#bigint": "1" }] })).toBe("Set(1, 2)");
    expect(formatItf({ tag: "Some", value: "m1" })).toBe('Some("m1")');
    expect(formatItf({ "#tup": [true, "a"] })).toBe('(true, "a")');
    expect(formatItf({ a: { "#bigint": "-3" } })).toBe("{ a: -3 }");
  });
});

const ACTIONS = { inc: "action:inc", dec: "action:dec" };

describe("state labels", () => {
  it("lists maps sharing a key type per key", () => {
    const label = stateLabeler(["status", "borrower", "day"], { status: "CopyId", borrower: "CopyId", day: null });
    const values = {
      status: { "#map": [["c2", variant("Available")], ["c1", variant("Loaned")]] },
      borrower: { "#map": [["c1", "m2"]] },
      day: { "#bigint": "3" },
    };
    expect(label(values)).toEqual([["c1: Loaned(m2)", "c2: Available"], ["day=3"]]);
    expect(labelText(label(values))).toBe("c1: Loaned(m2) · c2: Available | day=3");
  });

  it("shows variants by their display names", () => {
    const label = stateLabeler(["status", "borrower"], { status: "CopyId", borrower: "CopyId" }, { Loaned: "貸出中" });
    const values = {
      status: { "#map": [["本1", variant("Loaned")], ["本2", variant("Available")]] },
      borrower: { "#map": [["本1", "会員2"]] },
    };
    expect(labelText(label(values))).toBe("本1: 貸出中(会員2) · 本2: Available");
  });

  it("shows record fields like other values, with variants inside them by display name", () => {
    const label = stateLabeler(["selection"], { selection: null }, { Focused: "選択中", Loaned: "貸出中" });
    const record = { element: "本1", line: { "#bigint": "2" }, status: variant("Loaned") };
    expect(label({ selection: { tag: "Focused", value: record } })).toEqual([["selection=選択中({element: 本1, line: 2, status: 貸出中})"]]);
  });

  it("marks a missing entry when other values exist", () => {
    const label = stateLabeler(["a", "b", "c"], { a: "K", b: "K", c: "K" });
    expect(label({ a: { "#map": [["k", "A"]] }, b: { "#map": [] }, c: { "#map": [["k", "C"]] } })).toEqual([["k: A(-, C)"]]);
  });

  it("puts maps with different key types in separate groups", () => {
    const label = stateLabeler(["copies", "members"], { copies: "CopyId", members: "MemberId" });
    expect(labelText(label({ copies: { "#map": [["c1", "x"]] }, members: { "#map": [] } }))).toBe("c1: x | members: empty");
  });

  it("lists the groups in the order their first variables are declared", () => {
    const label = stateLabeler(["phase", "status", "day", "holder"], { phase: null, status: "CopyId", day: null, holder: "CopyId" });
    const values = { phase: "open", status: { "#map": [["c1", "Loaned"]] }, day: { "#bigint": "3" }, holder: { "#map": [["c1", "m1"]] } };
    expect(label(values)).toEqual([["phase=open"], ["c1: Loaned(m1)"], ["day=3"]]);
  });

  it("shows the items of a list like other values", () => {
    const label = stateLabeler(["queue"], { queue: null }, { Loaned: "貸出中" });
    expect(label({ queue: ["m1", variant("Loaned")] })).toEqual([["queue=[m1, 貸出中]"]]);
    expect(label({ queue: [] })).toEqual([["queue=[]"]]);
  });

  it("disambiguates colliding labels by state number", () => {
    const trace: ItfState[] = [{ x: "1", "mbt::actionTaken": "init" }, { x: { "#bigint": "1" }, "mbt::actionTaken": "inc" }];
    const [states] = buildStateGraph([trace], ["x"], ACTIONS, stateLabeler(["x"], {}));
    expect(states.map((s) => s.label)).toEqual(["x=1 #0", "x=1 #1"]);
    expect(states.map((s) => s.labelLines)).toEqual([["x=1 #0"], ["x=1 #1"]]);
  });

  it("splits the label into lines at its separators", () => {
    const trace: ItfState[] = [{ s: { "#map": [["c1", "A"], ["c2", "B"]] }, n: "0", "mbt::actionTaken": "init" }];
    const [states] = buildStateGraph([trace], ["s", "n"], ACTIONS, stateLabeler(["s", "n"], { s: "C", n: null }));
    expect(states[0].label).toBe("c1: A · c2: B | n=0");
    expect(states[0].labelLines).toEqual(["c1: A", "c2: B", "n=0"]);
  });
});

// ------------------------------------------------ property: trace aggregation
//
// Requirement: the state graph shows exactly the observed states and steps.
// Oracle: semantic equality of ITF values (maps compared as sets of entries),
// computed independently of the generator's canonical form.

const VARS = ["x", "y"];
const smallInt = fc.integer({ min: -2, max: 2 }).map((n) => ({ "#bigint": String(n) }));
const smallMap = fc
  // Few map values, so that the same map recurs with its entries in another order.
  .dictionary(fc.constantFrom("k1", "k2", "k3"), fc.integer({ min: 0, max: 1 }).map((n) => ({ "#bigint": String(n) })), { maxKeys: 3 })
  .chain((d) => {
    const entries = Object.entries(d);
    return fc.shuffledSubarray(entries, { minLength: entries.length, maxLength: entries.length });
  })
  .map((entries) => ({ "#map": entries }));
const value = fc.oneof(smallInt, smallMap);
const pick = fc.oneof(fc.constant({ tag: "None", value: unit }), fc.constantFrom("a", "b").map((v) => ({ tag: "Some", value: v })));
const itfState = (action: string) =>
  fc.record({ x: value, y: value, "mbt::actionTaken": fc.constant(action), "mbt::nondetPicks": fc.record({ p: pick }) }) as fc.Arbitrary<ItfState>;
const trace = fc
  .tuple(itfState("init"), fc.array(fc.constantFrom(...Object.keys(ACTIONS)).chain(itfState), { maxLength: 5 }))
  .map(([first, rest]) => [first, ...rest]);

function semantic(v: unknown): string {
  if (typeof v === "object" && v !== null && "#map" in v) {
    const entries = (v["#map"] as [unknown, unknown][]).map(([k, x]) => `${semantic(k)}=${semantic(x)}`);
    return `map(${[...new Set(entries)].sort().join(";")})`;
  }
  if (typeof v === "object" && v !== null && "#bigint" in v) return `int(${BigInt(v["#bigint"] as string)})`;
  return JSON.stringify(v);
}
const semanticState = (s: ItfState) => VARS.map((name) => semantic(s[name])).join("|");

describe("trace aggregation", () => {
  it("gives exactly the observed states and steps", async () => {
    await fc.assert(
      fc.property(fc.array(trace, { maxLength: 6 }), (traces) => {
        const [states, transitions, steps] = buildStateGraph(traces, VARS, ACTIONS, stateLabeler(VARS, {}));
        expect(new Set(states.map((s) => s.label)).size, "distinct states must not share a label").toBe(states.length);
        const allStates = traces.flat();

        // distinct states <-> semantically distinct valuations
        expect(states.length).toBe(new Set(allStates.map(semanticState)).size);
        expect(states.reduce((n, s) => n + s.observedCount, 0)).toBe(allStates.length);
        expect(steps).toBe(traces.reduce((n, t) => n + t.length - 1, 0));
        expect(transitions.reduce((n, t) => n + t.observedCount, 0)).toBe(steps);

        // every trace replays as a walk through the graph
        const idOf = new Map<string, string>();
        for (const s of states) {
          const members = new Set(
            allStates.filter((x) => formatItf(x.x) === s.values.x && formatItf(x.y) === s.values.y).map(semanticState),
          );
          expect(members.size, "a state node must stand for exactly one valuation").toBe(1);
          idOf.set([...members][0], s.id);
        }
        const edgeKey = (from: string, to: string, action: string, args: Record<string, string>) =>
          JSON.stringify([from, to, action, Object.entries(args).sort()]);
        const edges = new Set(transitions.map((t) => edgeKey(t.from, t.to, t.action, t.args)));
        expect(edges.size, "transitions must be distinct").toBe(transitions.length);
        const initial = new Set(states.filter((s) => s.initial).map((s) => s.id));
        expect(initial).toEqual(new Set(traces.map((t) => idOf.get(semanticState(t[0])))));
        for (const t of traces) {
          for (let i = 1; i < t.length; i++) {
            const picks = Object.entries(t[i]["mbt::nondetPicks"] ?? {}) as [string, { tag: string; value: string }][];
            const args = Object.fromEntries(picks.filter(([, p]) => p.tag === "Some").map(([k, p]) => [k, formatItf(p.value)]));
            const key = edgeKey(idOf.get(semanticState(t[i - 1]))!, idOf.get(semanticState(t[i]))!, ACTIONS[t[i]["mbt::actionTaken"] as keyof typeof ACTIONS], args);
            expect(edges.has(key)).toBe(true);
          }
        }
      }),
      { numRuns: 300 },
    );
  });

  it("labels a state independently of map entry order", async () => {
    const copies = fc.constantFrom("c1", "c2", "c3");
    /** A map's entries in declaration order, and the same entries in a random order. */
    const map = (values: fc.Arbitrary<string>) =>
      fc.dictionary(copies, values, { maxKeys: 3 }).chain((d) => {
        const entries = Object.entries(d);
        return fc.tuple(fc.constant(entries), fc.shuffledSubarray(entries, { minLength: entries.length, maxLength: entries.length }));
      });
    const label = stateLabeler(["status", "holder"], { status: "CopyId", holder: "CopyId" });
    await fc.assert(
      fc.property(map(fc.constantFrom("A", "B")), map(fc.constantFrom("m1", "m2")), ([status, statusShuffled], [holder, holderShuffled]) => {
        expect(label({ status: { "#map": statusShuffled }, holder: { "#map": holderShuffled } })).toEqual(
          label({ status: { "#map": status }, holder: { "#map": holder } }),
        );
      }),
      { numRuns: 200 },
    );
  });

  it("rejects a step by an unknown action", () => {
    const bad: ItfState[][] = [[{ x: 1, y: 1, "mbt::actionTaken": "init" }, { x: 2, y: 1, "mbt::actionTaken": "nope" }]];
    expect(caught(() => buildStateGraph(bad, VARS, ACTIONS, stateLabeler(VARS, {}))).code).toBe("TOOL_OUTPUT_UNEXPECTED");
  });
});
