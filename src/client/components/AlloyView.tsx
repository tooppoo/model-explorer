import { createMemo } from "solid-js";
import type { AlloyViewData } from "../../shared/contract";
import { GraphCanvas } from "../graph/GraphCanvas";
import type { GraphEdge, GraphNode } from "../graph/layout";
import { alloyHighlight, shown, type Explorer } from "../state/explorer";
import { AlloyDetail, AlloyExpectation, AlloyOutcome } from "./DetailPane";
import { ListSection } from "./ListSection";
import { Splitter } from "./Splitter";
import { t } from "../i18n";

export function AlloyView(props: { data: AlloyViewData; quintIds: ReadonlySet<string> | null; explorer: Explorer }) {
  const selected = () => props.explorer.selected("alloy");
  const select = (id: string | null) => props.explorer.select(id);
  const sigName = (id: string) => {
    const s = props.data.signatures.find((x) => x.id === id);
    return s ? shown(s) : id.replace("sig:", "");
  };

  const nodes = createMemo<GraphNode[]>(() =>
    props.data.signatures.map((s) => ({
      id: s.id,
      title: shown(s),
      tag: s.abstract ? t.graph.tagAbstract : s.multiplicity !== "set" ? s.multiplicity : undefined,
      lines: props.data.relations.filter((r) => r.from === s.id).map((r) => `${shown(r)}: ${r.multiplicity} ${sigName(r.to)}`),
    })),
  );
  const edges = createMemo<GraphEdge[]>(() => [
    ...props.data.relations.map((r) => ({ id: r.id, source: r.from, target: r.to, label: `${shown(r)} (${r.multiplicity})` })),
    ...props.data.signatures.flatMap((s) =>
      s.parent ? [{ id: `extends:${s.id}`, source: s.id, target: s.parent, label: t.graph.extends, dashed: true }] : [],
    ),
  ]);
  const highlighted = createMemo(() => alloyHighlight(props.data, selected()));
  const nodeSelect = (id: string | null) => select(id?.startsWith("extends:") ? id.slice("extends:".length) : id);

  return (
    <div class="view">
      <nav class="sidebar" aria-label={t.lists.alloyNav}>
        <ListSection title={t.lists.signatures} items={props.data.signatures} selected={selected()} onSelect={select} label={(s) => shown(s)} />
        <ListSection
          title={t.lists.relations}
          items={props.data.relations}
          selected={selected()}
          onSelect={select}
          label={(r) => `${sigName(r.from)}.${shown(r)}`}
        />
        <ListSection title={t.lists.paragraphs} items={props.data.paragraphs} selected={selected()} onSelect={select} label={(p) => `${p.kind} ${shown(p)}`} />
        <ListSection
          title={t.lists.commands}
          items={props.data.commands}
          selected={selected()}
          onSelect={select}
          label={(c) => c.displayName ?? c.source}
          extra={(c) => (
            <>
              <AlloyOutcome outcome={c.outcome} scope={c.scope} />
              <AlloyExpectation command={c} />
            </>
          )}
        />
      </nav>
      <Splitter pane="sidebar" />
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
      <Splitter pane="detail" />
      <aside class="detail" aria-label={t.detail.pane}>
        <AlloyDetail data={props.data} quintIds={props.quintIds} explorer={props.explorer} />
      </aside>
    </div>
  );
}
