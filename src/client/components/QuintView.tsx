import { createMemo, Show } from "solid-js";
import type { QuintViewData } from "../../shared/contract";
import { GraphCanvas } from "../graph/GraphCanvas";
import type { GraphEdge, GraphNode } from "../graph/layout";
import { compactValue, quintHighlight, transitionLabel, type Explorer } from "../state/explorer";
import { InvariantCheck, QuintDetail } from "./DetailPane";
import { ListSection } from "./ListSection";

export function QuintView(props: { data: QuintViewData; alloyIds: ReadonlySet<string> | null; explorer: Explorer }) {
  const selected = () => props.explorer.selected("quint");
  const select = (id: string | null) => props.explorer.select(id);
  const stateName = (id: string) => `S${id.replace("state:", "")}`;

  const nodes = createMemo<GraphNode[]>(() =>
    props.data.states.map((s) => ({
      id: s.id,
      title: stateName(s.id),
      tag: s.initial ? "initial" : undefined,
      lines: Object.entries(s.values).map(([k, v]) => `${k} = ${compactValue(v)}`),
    })),
  );
  const edges = createMemo<GraphEdge[]>(() =>
    props.data.transitions.map((t) => ({ id: t.id, source: t.from, target: t.to, label: transitionLabel(props.data, t) })),
  );
  const highlighted = createMemo(() => quintHighlight(props.data, selected()));
  const sim = () => props.data.simulation;

  return (
    <div class="view">
      <nav class="sidebar" aria-label="Quint elements">
        <ListSection title="State variables" items={props.data.variables} selected={selected()} onSelect={select} label={(v) => v.name} />
        <ListSection
          title="Actions"
          items={props.data.actions}
          selected={selected()}
          onSelect={select}
          label={(a) => (a.role === "action" ? a.name : `${a.name} (${a.role})`)}
        />
        <ListSection
          title="Invariants"
          items={props.data.invariants}
          selected={selected()}
          onSelect={select}
          label={(i) => i.name}
          extra={(i) => <InvariantCheck check={i.check} />}
        />
        <ListSection title="Observed states" items={props.data.states} selected={selected()} onSelect={select} label={(s) => stateName(s.id)} />
      </nav>
      <main class="canvas">
        <Show
          when={props.data.states.length}
          fallback={<p class="empty">No states were observed. Run the generator with simulation enabled.</p>}
        >
          <GraphCanvas
            label="Quint state graph: observed states and transitions"
            nodes={nodes()}
            edges={edges()}
            selectedId={selected()}
            highlighted={highlighted()}
            onSelect={select}
            rankdir="TB"
            edgeLabels="selection"
            roots={props.data.states.filter((s) => s.initial).map((s) => s.id)}
          />
        </Show>
        <p class="caption">
          Observed in {sim().traceCount} simulated traces ({sim().stepCount} steps, at most {sim().maxSteps} steps each, seed{" "}
          {sim().seed}). States or steps that were not observed may still be reachable. Select a state or an action to label its transitions.
        </p>
      </main>
      <aside class="detail" aria-label="Details">
        <QuintDetail data={props.data} alloyIds={props.alloyIds} explorer={props.explorer} />
      </aside>
    </div>
  );
}
