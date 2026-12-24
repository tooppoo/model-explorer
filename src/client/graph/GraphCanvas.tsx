import { createEffect, createMemo, createSignal, For, Show, untrack } from "solid-js";
import { t } from "../i18n";
import { edgePath, layoutGraph, type GraphEdge, type GraphNode, type Layout, type Point } from "./layout";

interface Props {
  nodes: GraphNode[];
  edges: GraphEdge[];
  selectedId: string | null;
  highlighted: ReadonlySet<string>;
  onSelect: (id: string | null) => void;
  label: string;
  rankdir?: "LR" | "TB";
  /** "selection": show an edge label only while the edge is selected or highlighted. */
  edgeLabels?: "always" | "selection";
  /** Nodes laid out first (e.g. initial states); others are ranked by distance from them. */
  roots?: string[];
  /** Distance between ranks. */
  rankGap?: number;
  /** Draw edges as smooth curves instead of straight segments. */
  curved?: boolean;
}

interface View {
  x: number;
  y: number;
  k: number;
}

const labelPosition = (e: { points: Point[]; labelAt: Point }) => {
  const mid = e.points[Math.floor(e.points.length / 2)] ?? e.labelAt;
  return e.points.length && !(e.labelAt.x || e.labelAt.y) ? { x: mid.x, y: mid.y } : { x: e.labelAt.x, y: e.labelAt.y };
};

const MIN_FIT = 0.75;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function GraphCanvas(props: Props) {
  let svg: SVGSVGElement | undefined;
  const placed = createMemo(() => layoutGraph(props.nodes, props.edges, props.rankdir, props.edgeLabels !== "selection", props.roots, props.rankGap));
  const [view, setView] = createSignal<View>({ x: 0, y: 0, k: 1 });
  const [drag, setDrag] = createSignal<{ px: number; py: number; moved: boolean } | null>(null);

  const fit = (layout: Layout) => {
    if (!svg) return;
    const { width, height } = layout;
    const box = svg.getBoundingClientRect();
    if (!width || !height || !box.width) return;
    // Never shrink below MIN_FIT so text stays readable. An oversized graph starts at its top and pans;
    // horizontally it is centred on the root nodes (e.g. initial states), or else starts at its left edge.
    const k = Math.max(MIN_FIT, Math.min(box.width / width, box.height / height, 1.5));
    const rootXs = layout.nodes.filter((n) => props.roots?.includes(n.id)).map((n) => n.x);
    const overflowX = width * k > box.width;
    const x = !overflowX
      ? (box.width - width * k) / 2
      : rootXs.length
        ? clamp(box.width / 2 - (rootXs.reduce((a, b) => a + b, 0) / rootXs.length) * k, box.width - width * k, 0)
        : 0;
    setView({ k, x, y: Math.max(0, (box.height - height * k) / 2) });
  };
  // Refit whenever the layout changes; apply runs after the DOM is updated.
  createEffect(
    () => placed(),
    (layout) => fit(layout),
  );
  // Bring a node selected elsewhere (a list, a link, the URL) into view when it lies outside the canvas.
  createEffect(
    () => placed().nodes.find((n) => n.id === props.selectedId),
    (n) => {
      if (!n || !svg) return;
      const box = svg.getBoundingClientRect();
      const v = untrack(view);
      const left = v.x + (n.x - n.width / 2) * v.k;
      const top = v.y + (n.y - n.height / 2) * v.k;
      const inside = left >= 0 && top >= 0 && left + n.width * v.k <= box.width && top + n.height * v.k <= box.height;
      if (!inside) setView({ ...v, x: box.width / 2 - n.x * v.k, y: box.height / 2 - n.y * v.k });
    },
  );

  const zoomBy = (factor: number, cx?: number, cy?: number) => {
    if (!svg) return;
    const box = svg.getBoundingClientRect();
    const ox = cx ?? box.width / 2;
    const oy = cy ?? box.height / 2;
    setView((v) => {
      const k = Math.min(4, Math.max(0.2, v.k * factor));
      return { k, x: ox - ((ox - v.x) * k) / v.k, y: oy - ((oy - v.y) * k) / v.k };
    });
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const box = e.currentTarget instanceof Element ? e.currentTarget.getBoundingClientRect() : null;
    if (!box) return;
    zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - box.left, e.clientY - box.top);
  };
  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    setDrag({ px: e.clientX, py: e.clientY, moved: false });
  };
  const onPointerMove = (e: PointerEvent) => {
    const d = drag();
    if (!d) return;
    const dx = e.clientX - d.px;
    const dy = e.clientY - d.py;
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    if (!d.moved) svg?.setPointerCapture(e.pointerId);
    setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
    setDrag({ px: e.clientX, py: e.clientY, moved: true });
  };
  const onPointerUp = (e: PointerEvent) => {
    const d = drag();
    setDrag(null);
    if (d && !d.moved && e.target === svg) props.onSelect(null);
  };
  const select = (id: string) => (e: MouseEvent) => {
    e.stopPropagation();
    props.onSelect(id);
  };
  const state = (id: string) =>
    props.selectedId === id ? "selected" : props.highlighted.has(id) ? "highlighted" : props.highlighted.size ? "dimmed" : "";

  return (
    <div class="graph">
      <div class="graph-toolbar" role="toolbar" aria-label={t.graph.controls}>
        <button type="button" onClick={() => zoomBy(1.25)} aria-label={t.graph.zoomIn}>+</button>
        <button type="button" onClick={() => zoomBy(0.8)} aria-label={t.graph.zoomOut}>−</button>
        <button type="button" onClick={() => fit(placed())}>{t.graph.fit}</button>
      </div>
      <svg
        ref={(el) => (svg = el)}
        role="img"
        aria-label={props.label}
        class={{ dragging: !!drag()?.moved }}
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
      >
        <defs>
          <marker id="arrow" viewBox="0 0 10 10" refX="10" refY="5" markerUnits="userSpaceOnUse" markerWidth="9" markerHeight="9" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" class="arrowhead" />
          </marker>
        </defs>
        <g transform={`translate(${view().x},${view().y}) scale(${view().k})`}>
          <For each={placed().edges}>
            {(e) => (
              <g class={`edge ${state(e.id)}`} data-id={e.id} onClick={select(e.id)}>
                <path d={edgePath(e.points, props.curved)} class="edge-hit" />
                <path d={edgePath(e.points, props.curved)} class={["edge-line", { dashed: !!e.dashed }]} marker-end="url(#arrow)" />
                <title>{e.label}</title>
                <Show when={props.edgeLabels !== "selection" || state(e.id) === "selected" || state(e.id) === "highlighted"}>
                  <text {...labelPosition(e)} class="edge-label" text-anchor="middle" dominant-baseline="middle">
                    {e.label}
                  </text>
                </Show>
              </g>
            )}
          </For>
          <For each={placed().nodes}>
            {(n) => (
              <g
                class={`node ${state(n.id)}`}
                data-id={n.id}
                transform={`translate(${n.x - n.width / 2},${n.y - n.height / 2})`}
               
                onClick={select(n.id)}
              >
                <rect width={n.width} height={n.height} rx="6" />
                <text x="14" y="23" class="node-title">
                  {n.title}
                  <Show when={n.tag}>
                    <tspan class="node-tag"> «{n.tag}»</tspan>
                  </Show>
                </text>
                <For each={n.lines}>
                  {(line, i) => (
                    <text x="14" y={23 + 19 * (i() + 1)} class="node-line">
                      {line}
                    </text>
                  )}
                </For>
              </g>
            )}
          </For>
        </g>
      </svg>
    </div>
  );
}
