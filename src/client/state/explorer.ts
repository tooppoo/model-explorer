import { createSignal, createStore } from "solid-js";
import type {
  AlloyCommand,
  AlloyParagraph,
  AlloyRelation,
  AlloySignature,
  AlloyViewData,
  QuintAction,
  QuintInvariant,
  QuintState,
  QuintTransition,
  QuintVariable,
  QuintViewData,
  ViewKind,
} from "../../shared/contract";

// ------------------------------------------------------------ element index

export type AlloyElement =
  | { kind: "signature"; item: AlloySignature }
  | { kind: "relation"; item: AlloyRelation }
  | { kind: "paragraph"; item: AlloyParagraph }
  | { kind: "command"; item: AlloyCommand };

export type QuintElement =
  | { kind: "variable"; item: QuintVariable }
  | { kind: "action"; item: QuintAction }
  | { kind: "invariant"; item: QuintInvariant }
  | { kind: "state"; item: QuintState }
  | { kind: "transition"; item: QuintTransition };

export function indexAlloy(d: AlloyViewData): Map<string, AlloyElement> {
  return new Map<string, AlloyElement>([
    ...d.signatures.map((item) => [item.id, { kind: "signature", item }] as const),
    ...d.relations.map((item) => [item.id, { kind: "relation", item }] as const),
    ...d.paragraphs.map((item) => [item.id, { kind: "paragraph", item }] as const),
    ...d.commands.map((item) => [item.id, { kind: "command", item }] as const),
  ]);
}

export function indexQuint(d: QuintViewData): Map<string, QuintElement> {
  return new Map<string, QuintElement>([
    ...d.variables.map((item) => [item.id, { kind: "variable", item }] as const),
    ...d.actions.map((item) => [item.id, { kind: "action", item }] as const),
    ...d.invariants.map((item) => [item.id, { kind: "invariant", item }] as const),
    ...d.states.map((item) => [item.id, { kind: "state", item }] as const),
    ...d.transitions.map((item) => [item.id, { kind: "transition", item }] as const),
  ]);
}

// ------------------------------------------------------- derived relations

export interface StateActivity {
  incoming: QuintTransition[];
  outgoing: QuintTransition[];
  /**
   * Ordinary actions with no observed transition out of the state. Unknown
   * whether they are enabled there: the simulation only samples behaviour.
   */
  notObserved: QuintAction[];
}

export function stateActivity(d: QuintViewData, stateId: string): StateActivity {
  const outgoing = d.transitions.filter((t) => t.from === stateId);
  const observedActions = new Set(outgoing.map((t) => t.action));
  return {
    incoming: d.transitions.filter((t) => t.to === stateId),
    outgoing,
    notObserved: d.actions.filter((a) => a.role === "action" && !observedActions.has(a.id)),
  };
}

export function transitionLabel(d: QuintViewData, t: QuintTransition): string {
  const name = d.actions.find((a) => a.id === t.action)?.name ?? t.action;
  const args = Object.entries(t.args).map(([k, v]) => `${k}=${v}`);
  return args.length ? `${name} ${args.join(" ")}` : name;
}

/** Whether the outcome matches the command's declared `expect` (1 = a solution, 0 = none). */
export function expectationMet(c: { outcome: string; expect: 0 | 1 | null }): boolean | null {
  if (c.expect === null) return null;
  const found = c.outcome === "instance-found" || c.outcome === "counterexample-found";
  return found === (c.expect === 1);
}

/** The generated label of a state, or its id when the state is unknown. */
export function stateLabel(d: QuintViewData, id: string): string {
  return d.states.find((s) => s.id === id)?.label ?? id;
}

/** One line range covering every state variable declaration (states are defined by them). */
export function variablesSpan(d: QuintViewData): { startLine: number; endLine: number } | undefined {
  if (!d.variables.length) return undefined;
  return {
    startLine: Math.min(...d.variables.map((v) => v.span.startLine)),
    endLine: Math.max(...d.variables.map((v) => v.span.endLine)),
  };
}

/** Elements to emphasise in the structure graph for a selection. */
export function alloyHighlight(d: AlloyViewData, id: string | null): Set<string> {
  if (!id) return new Set();
  const paragraph = (pid: string | null) => d.paragraphs.find((p) => p.id === pid);
  if (id.startsWith("sig:")) {
    return new Set([id, ...d.relations.filter((r) => r.from === id || r.to === id).flatMap((r) => [r.id, r.from, r.to])]);
  }
  const relation = d.relations.find((r) => r.id === id);
  if (relation) return new Set([id, relation.from, relation.to]);
  const p = paragraph(id) ?? paragraph(d.commands.find((c) => c.id === id)?.target ?? null);
  return new Set(p?.references ?? []);
}

/** Elements to emphasise in the state graph for a selection. */
export function quintHighlight(d: QuintViewData, id: string | null): Set<string> {
  if (!id) return new Set();
  if (d.actions.some((a) => a.id === id)) {
    return new Set(d.transitions.filter((t) => t.action === id).flatMap((t) => [t.id, t.from, t.to]));
  }
  const t = d.transitions.find((x) => x.id === id);
  if (t) return new Set([t.id, t.from, t.to]);
  if (d.states.some((s) => s.id === id)) {
    return new Set([id, ...stateActivity(d, id).outgoing.flatMap((x) => [x.id, x.to])]);
  }
  return new Set();
}

// -------------------------------------------------------- selection state

export interface Location {
  view: ViewKind;
  id: string | null;
}

/** Active view, per-view selection, and a back stack of visited locations. */
export function createExplorer(initialView: ViewKind = "alloy") {
  const [view, setView] = createSignal<ViewKind>(initialView);
  const [selection, setSelection] = createStore<Record<ViewKind, string | null>>({ alloy: null, quint: null });
  const [history, setHistory] = createSignal<Location[]>([]);

  const current = (): Location => ({ view: view(), id: selection[view()] });
  const go = (to: Location) => {
    const from = current();
    if (from.view === to.view && from.id === to.id) return;
    setHistory((h) => [...h, from]);
    setView(to.view);
    setSelection((s) => {
      s[to.view] = to.id;
    });
  };

  return {
    view,
    selected: (v: ViewKind) => selection[v],
    /** Select an element in the active view (null clears). */
    select: (id: string | null) => go({ view: view(), id }),
    /** Follow a reference, possibly into the other view. */
    navigate: (v: ViewKind, id: string) => go({ view: v, id }),
    switchView: (v: ViewKind) => go({ view: v, id: selection[v] }),
    canGoBack: () => history().length > 0,
    back: () => {
      const h = history();
      const last = h[h.length - 1];
      if (!last) return;
      setHistory(h.slice(0, -1));
      setView(last.view);
      setSelection((s) => {
        s[last.view] = last.id;
      });
    },
  };
}

export type Explorer = ReturnType<typeof createExplorer>;
