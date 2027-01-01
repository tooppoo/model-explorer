import { createSignal, createStore, onCleanup, untrack } from "solid-js";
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

/** The name to show for a declaration: its `@label` display name, or else its identifier. */
export function shown(x: { name: string; displayName: string | null }): string {
  return x.displayName ?? x.name;
}

/** The identifier to show beside a display name; undefined when the identifier is what is shown. */
export function identifierBeside(x: { name: string; displayName: string | null }): string | undefined {
  return x.displayName === null ? undefined : x.name;
}

/** An action parameter's shown name, or the name itself for an unknown action or parameter. */
export function parameterName(d: QuintViewData, actionId: string, param: string): string {
  const p = d.actions.find((a) => a.id === actionId)?.params.find((x) => x.name === param);
  return p ? shown(p) : param;
}

/** A transition's picked arguments by shown parameter name, one per entry, e.g. `会員="会員1"`. */
export function transitionArgs(d: QuintViewData, t: QuintTransition): string[] {
  return Object.entries(t.args).map(([k, v]) => `${parameterName(d, t.action, k)}=${v}`);
}

export function transitionLabel(d: QuintViewData, t: QuintTransition): string {
  const action = d.actions.find((a) => a.id === t.action);
  const name = action ? shown(action) : t.action;
  return [name, ...transitionArgs(d, t)].join(" ");
}

const ATOM = /^(.*)\$(\d+)$/;

/** An Alloy atom such as `Copy$0`, with its signature's shown name in place of the signature name. */
export function alloyAtom(d: AlloyViewData, atom: string): string {
  const m = ATOM.exec(atom);
  const sig = m && d.signatures.find((s) => s.name === m[1]);
  return m && sig ? `${shown(sig)}$${m[2]}` : atom;
}

/** The shown name of a field of the atom's signature, as it appears in an Alloy instance. */
export function alloyAtomField(d: AlloyViewData, atom: string, field: string): string {
  const owner = ATOM.exec(atom)?.[1];
  const relation = d.relations.find((r) => r.id === `field:${owner}.${field}`);
  return relation ? shown(relation) : field;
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

/** A state's label as lines: one per key of grouped maps and one per other variable. */
export function stateLines(d: QuintViewData, id: string): string[] {
  return d.states.find((s) => s.id === id)?.labelLines ?? [id];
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
  /** The project's id, or null for the first project in the manifest. */
  project: string | null;
  view: ViewKind;
  id: string | null;
}

const VIEW_KINDS: readonly ViewKind[] = ["alloy", "quint"];

/** The URL hash of a location, e.g. `#project=library-lending&view=quint&sel=state%3A2`. */
export function locationHash(l: Location): string {
  const q = new URLSearchParams({ ...(l.project === null ? {} : { project: l.project }), view: l.view });
  if (l.id !== null) q.set("sel", l.id);
  return `#${q}`;
}

/** The location a URL hash names. An unknown view falls back to the first; project and element ids are checked against the data. */
export function parseLocationHash(hash: string): Location {
  const q = new URLSearchParams(hash.replace(/^#/, ""));
  const view = VIEW_KINDS.find((v) => v === q.get("view")) ?? VIEW_KINDS[0]!;
  return { project: q.get("project") || null, view, id: q.get("sel") || null };
}

/**
 * Session history as the explorer uses it. Each entry carries its position, so the explorer
 * knows whether back and forward stay inside the app. A position of null marks an entry the
 * app did not create, such as a hash typed into the address bar.
 */
export interface HistoryPort {
  current(): { location: Location; position: number | null };
  push(l: Location, position: number): void;
  replace(l: Location, position: number): void;
  back(): void;
  forward(): void;
  /** Called after the user or the app moves to another entry. Returns a function that stops listening. */
  listen(onMove: (l: Location, position: number | null) => void): () => void;
}

const positionOf = (state: unknown): number | null =>
  typeof state === "object" && state !== null && "position" in state && typeof state.position === "number" ? state.position : null;

/** The browser's session history, with the location in the URL hash. */
export function browserHistory(win: Window = window): HistoryPort {
  return {
    current: () => ({ location: parseLocationHash(win.location.hash), position: positionOf(win.history.state) }),
    push: (l, position) => win.history.pushState({ position }, "", locationHash(l)),
    replace: (l, position) => win.history.replaceState({ position }, "", locationHash(l)),
    back: () => win.history.back(),
    forward: () => win.history.forward(),
    listen: (onMove) => {
      const handler = (e: PopStateEvent) => onMove(parseLocationHash(win.location.hash), positionOf(e.state));
      win.addEventListener("popstate", handler);
      return () => win.removeEventListener("popstate", handler);
    },
  };
}

/** Active project and view, and the project's selection per view, kept in step with session history. */
export function createExplorer(history: HistoryPort = browserHistory()) {
  const start = history.current();
  if (start.position === null) history.replace(start.location, 0);
  const [project, setProject] = createSignal<string | null>(start.location.project);
  const [view, setView] = createSignal<ViewKind>(start.location.view);
  const [selection, setSelection] = createStore<Record<ViewKind, string | null>>({
    alloy: null,
    quint: null,
    [start.location.view]: start.location.id,
  });
  // position: this entry's place among the app's entries; last: the furthest entry forward is known to reach.
  const startPosition = start.position ?? 0;
  const [place, setPlace] = createSignal({ position: startPosition, last: startPosition });

  // Unknown until the manifest is read; until then, null stands for the first project.
  let defaultProject: string | null = null;
  const named = (l: Location): Location => ({ ...l, project: l.project ?? defaultProject });

  const show = (l: Location) => {
    const sameProject = l.project === (untrack(project) ?? defaultProject);
    setProject(l.project);
    setView(l.view);
    setSelection((s) => {
      // Element ids are only unique within a project, so a selection does not carry over to another one.
      if (!sameProject) s.alloy = s.quint = null;
      s[l.view] = l.id;
    });
  };
  const go = (target: Location) => {
    const to = named(target);
    if ((project() ?? defaultProject) === to.project && view() === to.view && selection[to.view] === to.id) return;
    const position = place().position + 1;
    history.push(to, position);
    setPlace({ position, last: position });
    show(to);
  };

  const stop = history.listen((entry, position) => {
    const l = named(entry);
    if (position === null) {
      // An entry the app did not create (a typed hash) becomes the newest app entry.
      const next = place().position + 1;
      history.replace(l, next);
      setPlace({ position: next, last: next });
    } else {
      setPlace((p) => ({ position, last: Math.max(p.last, position) }));
    }
    show(l);
  });
  onCleanup(stop);

  return {
    /** The active project's id, or null for the first project in the manifest. */
    project,
    view,
    selected: (v: ViewKind) => selection[v],
    /** Select an element in the active view (null clears). */
    select: (id: string | null) => go({ project: project(), view: view(), id }),
    /** Follow a reference, possibly into the other view. */
    navigate: (v: ViewKind, id: string) => go({ project: project(), view: v, id }),
    switchView: (v: ViewKind) => go({ project: project(), view: v, id: selection[v] }),
    /** Say which project is listed first, so that URLs name it and keep opening it when the order changes. */
    nameDefaultProject: (id: string) => {
      defaultProject = id;
      const { location, position } = history.current();
      history.replace(named(location), position ?? 0);
    },
    /** Open another project in the active view, with nothing selected. */
    switchProject: (id: string) => go({ project: id, view: view(), id: null }),
    canGoBack: () => place().position > 0,
    canGoForward: () => place().position < place().last,
    back: () => history.back(),
    forward: () => history.forward(),
  };
}

export type Explorer = ReturnType<typeof createExplorer>;
