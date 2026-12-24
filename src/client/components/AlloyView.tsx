import { createMemo } from "solid-js";
import type { AlloyViewData } from "../../shared/contract";
import { GraphCanvas } from "../graph/GraphCanvas";
import type { GraphEdge, GraphNode } from "../graph/layout";
import { alloyHighlight, type Explorer } from "../state/explorer";
import { AlloyDetail, AlloyExpectation, AlloyOutcome } from "./DetailPane";
import { ListSection } from "./ListSection";
import { Splitter } from "./Splitter";
import { t } from "../i18n";

export function AlloyView(props: { data: AlloyViewData; quintIds: ReadonlySet<string> | null; explorer: Explorer }) {
  const selected = () => props.explorer.selected("alloy");
  const select = (id: string | null) => props.explorer.select(id);

  const nodes = createMemo<GraphNode[]>(() =>
    props.data.signatures.map((s) => ({
      id: s.id,
      title: s.name,
      tag: s.abstract ? t.graph.tagAbstract : s.multiplicity !== "set" ? s.multiplicity : undefined,
      lines: props.data.relations.filter((r) => r.from === s.id).map((r) => `${r.name}: ${r.multiplicity} ${r.to.replace("sig:", "")}`),
    })),
  );
  const edges = createMemo<GraphEdge[]>(() => [
    ...props.data.relations.map((r) => ({ id: r.id, source: r.from, target: r.to, label: `${r.name} (${r.multiplicity})` })),
    ...props.data.signatures.flatMap((s) =>
      s.parent ? [{ id: `extends:${s.id}`, source: s.id, target: s.parent, label: t.graph.extends, dashed: true }] : [],
    ),
  ]);
  const highlighted = createMemo(() => alloyHighlight(props.data, selected()));
  const nodeSelect = (id: string | null) => select(id?.startsWith("extends:") ? id.slice("extends:".length) : id);

  return (
    <div class="view">
      <nav class="sidebar" aria-label={t.lists.alloyNav}>
        <ListSection title={t.lists.signatures} items={props.data.signatures} selected={selected()} onSelect={select} label={(s) => s.name} />
        <ListSection
          title={t.lists.relations}
          items={props.data.relations}
          selected={selected()}
          onSelect={select}
          label={(r) => `${r.from.replace("sig:", "")}.${r.name}`}
        />
        <ListSection title={t.lists.paragraphs} items={props.data.paragraphs} selected={selected()} onSelect={select} label={(p) => `${p.kind} ${p.name}`} />
        <ListSection
          title={t.lists.commands}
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
          label={t.graph.alloyLabel}
          nodes={nodes()}
          edges={edges()}
          selectedId={selected()}
          highlighted={highlighted()}
          onSelect={nodeSelect}
        />
        <p class="caption">
          {t.graph.alloyCaption}
        </p>
      </main>
      <Splitter />
      <aside class="detail" aria-label={t.detail.pane}>
        <AlloyDetail data={props.data} quintIds={props.quintIds} explorer={props.explorer} />
      </aside>
    </div>
  );
}
