import { createMemo, Show } from "solid-js";
import type { QuintViewData } from "../../shared/contract";
import { GraphCanvas } from "../graph/GraphCanvas";
import type { GraphEdge, GraphNode } from "../graph/layout";
import { quintHighlight, shown, transitionLabel, type Explorer } from "../state/explorer";
import { InvariantCheck, Lines, QuintDetail } from "./DetailPane";
import { ListSection } from "./ListSection";
import { Splitter } from "./Splitter";
import { t } from "../i18n";

export function QuintView(props: { data: QuintViewData; alloyIds: ReadonlySet<string> | null; explorer: Explorer }) {
  const selected = () => props.explorer.selected("quint");
  const select = (id: string | null) => props.explorer.select(id);

  const nodes = createMemo<GraphNode[]>(() =>
    props.data.states.map((s) => ({
      id: s.id,
      title: s.labelLines[0] ?? s.label,
      tag: s.initial ? t.graph.tagInitial : undefined,
      lines: s.labelLines.slice(1),
    })),
  );
  const edges = createMemo<GraphEdge[]>(() =>
    props.data.transitions.map((t) => ({ id: t.id, source: t.from, target: t.to, label: transitionLabel(props.data, t) })),
  );
  const highlighted = createMemo(() => quintHighlight(props.data, selected()));
  const sim = () => props.data.simulation;

  return (
    <div class="view">
      <nav class="sidebar" aria-label={t.lists.quintNav}>
        <ListSection title={t.lists.variables} items={props.data.variables} selected={selected()} onSelect={select} label={(v) => shown(v)} />
        <ListSection
          title={t.lists.actions}
          items={props.data.actions}
          selected={selected()}
          onSelect={select}
          label={(a) => (a.role === "action" ? shown(a) : `${shown(a)} (${a.role})`)}
        />
        <ListSection
          title={t.lists.invariants}
          items={props.data.invariants}
          selected={selected()}
          onSelect={select}
          label={(i) => shown(i)}
          extra={(i) => <InvariantCheck check={i.check} />}
        />
        <ListSection
          title={t.lists.states}
          items={props.data.states}
          selected={selected()}
          onSelect={select}
          label={(s) => <Lines of={s.labelLines} />}
          boxed
        />
      </nav>
      <Splitter pane="sidebar" />
      <main class="canvas">
        <Show
          when={props.data.states.length}
          fallback={<p class="empty">{t.graph.noStates}</p>}
        >
          <GraphCanvas
            label={t.graph.quintLabel}
            nodes={nodes()}
            edges={edges()}
            selectedId={selected()}
            highlighted={highlighted()}
            onSelect={select}
            rankdir="TB"
            rankGap={240}
            curved
            edgeLabels="selection"
            roots={props.data.states.filter((s) => s.initial).map((s) => s.id)}
          />
        </Show>
        <p class="caption">{t.graph.quintCaption(sim().traceCount, sim().stepCount, sim().maxSteps, sim().seed)}</p>
      </main>
      <Splitter pane="detail" />
      <aside class="detail" aria-label={t.detail.pane}>
        <QuintDetail data={props.data} alloyIds={props.alloyIds} explorer={props.explorer} />
      </aside>
    </div>
  );
}
