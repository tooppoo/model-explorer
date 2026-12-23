import { createMemo } from "solid-js";
import type { AlloyViewData } from "../../shared/contract";
import { GraphCanvas } from "../graph/GraphCanvas";
import type { GraphEdge, GraphNode } from "../graph/layout";
import { alloyHighlight, type Explorer } from "../state/explorer";
import { AlloyDetail, AlloyExpectation, AlloyOutcome } from "./DetailPane";
import { ListSection } from "./ListSection";

export function AlloyView(props: { data: AlloyViewData; quintIds: ReadonlySet<string> | null; explorer: Explorer }) {
  const selected = () => props.explorer.selected("alloy");
  const select = (id: string | null) => props.explorer.select(id);

  const nodes = createMemo<GraphNode[]>(() =>
    props.data.signatures.map((s) => ({
      id: s.id,
      title: s.name,
      tag: s.abstract ? "abstract" : s.multiplicity !== "set" ? s.multiplicity : undefined,
      lines: props.data.relations.filter((r) => r.from === s.id).map((r) => `${r.name}: ${r.multiplicity} ${r.to.replace("sig:", "")}`),
    })),
  );
  const edges = createMemo<GraphEdge[]>(() => [
    ...props.data.relations.map((r) => ({ id: r.id, source: r.from, target: r.to, label: `${r.name} (${r.multiplicity})` })),
    ...props.data.signatures.flatMap((s) =>
      s.parent ? [{ id: `extends:${s.id}`, source: s.id, target: s.parent, label: "extends", dashed: true }] : [],
    ),
  ]);
  const highlighted = createMemo(() => alloyHighlight(props.data, selected()));
  const nodeSelect = (id: string | null) => select(id?.startsWith("extends:") ? id.slice("extends:".length) : id);

  return (
    <div class="view">
      <nav class="sidebar" aria-label="Alloy elements">
        <ListSection title="Signatures" items={props.data.signatures} selected={selected()} onSelect={select} label={(s) => s.name} />
        <ListSection
          title="Relations"
          items={props.data.relations}
          selected={selected()}
          onSelect={select}
          label={(r) => `${r.from.replace("sig:", "")}.${r.name}`}
        />
        <ListSection title="Facts / predicates / assertions" items={props.data.paragraphs} selected={selected()} onSelect={select} label={(p) => `${p.kind} ${p.name}`} />
        <ListSection
          title="Commands"
          items={props.data.commands}
          selected={selected()}
          onSelect={select}
          label={(c) => c.source}
          extra={(c) => (
            <>
              <AlloyOutcome outcome={c.outcome} scope={c.scope} />
              <AlloyExpectation command={c} />
            </>
          )}
        />
      </nav>
      <main class="canvas">
        <GraphCanvas
          label="Alloy structure graph: signatures and relations"
          nodes={nodes()}
          edges={edges()}
          selectedId={selected()}
          highlighted={highlighted()}
          onSelect={nodeSelect}
        />
        <p class="caption">
          Boxes are signatures, arrows are relations (field multiplicity in parentheses), dashed arrows are <code>extends</code>.
        </p>
      </main>
      <aside class="detail" aria-label="Details">
        <AlloyDetail data={props.data} quintIds={props.quintIds} explorer={props.explorer} />
      </aside>
    </div>
  );
}
