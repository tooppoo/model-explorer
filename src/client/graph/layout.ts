import { Graph, layout } from "@dagrejs/dagre";

export interface GraphNode {
  id: string;
  title: string;
  lines: string[];
  tag?: string;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  label: string;
  dashed?: boolean;
}

export interface Point {
  x: number;
  y: number;
}

export interface PlacedNode extends GraphNode {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PlacedEdge extends GraphEdge {
  points: Point[];
  labelAt: Point;
}

export interface Layout {
  nodes: PlacedNode[];
  edges: PlacedEdge[];
  width: number;
  height: number;
}

const CHAR = 8.6;
/** CJK ideographs, kana, Hangul and full-width forms take about two Latin character widths. */
const WIDE = /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꥠ-꥿가-힣豈-﫿︰-﹏＀-｠￠-￦]/u;

/** Text width in Latin character widths, counting wide characters twice. */
export function columns(text: string): number {
  let n = 0;
  for (const ch of text) n += WIDE.test(ch) ? 2 : 1;
  return n;
}
const LINE = 19;
const PAD = 14;

function nodeSize(n: GraphNode): { width: number; height: number } {
  const longest = Math.max(columns(n.title) + (n.tag ? columns(n.tag) + 3 : 0), ...n.lines.map(columns));
  return { width: Math.max(80, longest * CHAR + 2 * PAD), height: (1 + n.lines.length) * LINE + PAD };
}

/** Layered layout. Edges with unknown endpoints are skipped; validated data has none. */
export function layoutGraph(
  nodes: GraphNode[],
  edges: GraphEdge[],
  rankdir: "LR" | "TB" = "LR",
  reserveLabelSpace = true,
  roots: string[] = [],
  ranksep = 90,
): Layout {
  const g = new Graph({ multigraph: true });
  g.setGraph({ rankdir, acyclicer: "greedy", nodesep: 40, ranksep, edgesep: 20, marginx: 20, marginy: 20 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const n of nodes) g.setNode(n.id, nodeSize(n));
  const ids = new Set(nodes.map((n) => n.id));
  const kept = edges.filter((e) => ids.has(e.source) && ids.has(e.target));
  // With roots, rank nodes by BFS depth from them: edges pointing back toward a root are laid out reversed.
  const depth = new Map(roots.map((r) => [r, 0]));
  for (const queue = [...roots]; queue.length; ) {
    const v = queue.shift()!;
    for (const e of kept) {
      if (e.source === v && !depth.has(e.target)) {
        depth.set(e.target, depth.get(v)! + 1);
        queue.push(e.target);
      }
    }
  }
  const isBack = (e: GraphEdge) => (depth.get(e.target) ?? Infinity) < (depth.get(e.source) ?? -Infinity);
  for (const e of kept) {
    const [v, w] = isBack(e) ? [e.target, e.source] : [e.source, e.target];
    g.setEdge(v, w, reserveLabelSpace ? { width: columns(e.label) * CHAR * 0.9, height: LINE, labelpos: "c" } : {}, e.id);
  }
  layout(g);
  const graph = g.graph();
  return {
    nodes: nodes.map((n) => {
      const p = g.node(n.id);
      return { ...n, x: p.x, y: p.y, width: p.width, height: p.height };
    }),
    edges: kept.map((e) => {
      const p = isBack(e) ? g.edge(e.target, e.source, e.id) : g.edge(e.source, e.target, e.id);
      const points = p.points ?? [];
      return { ...e, points: isBack(e) ? [...points].reverse() : points, labelAt: { x: p.x ?? 0, y: p.y ?? 0 } };
    }),
    width: graph.width ?? 0,
    height: graph.height ?? 0,
  };
}

/** SVG path data through the points: straight segments, or a uniform cubic B-spline that bends smoothly. */
export function edgePath(points: Point[], curved = false): string {
  const [first, ...rest] = points;
  if (!first) return "";
  if (!curved || points.length < 3) return [`M${first.x},${first.y}`, ...rest.map((p) => `L${p.x},${p.y}`)].join(" ");
  const at = (x: number, y: number) => `${x},${y}`;
  const parts = [`M${at(first.x, first.y)}`];
  let [p0, p1] = [first, rest[0]!];
  parts.push(`L${at((5 * p0.x + p1.x) / 6, (5 * p0.y + p1.y) / 6)}`);
  const curveTo = (q: Point) =>
    parts.push(
      `C${at((2 * p0.x + p1.x) / 3, (2 * p0.y + p1.y) / 3)} ${at((p0.x + 2 * p1.x) / 3, (p0.y + 2 * p1.y) / 3)} ${at((p0.x + 4 * p1.x + q.x) / 6, (p0.y + 4 * p1.y + q.y) / 6)}`,
    );
  for (const q of rest.slice(1)) {
    curveTo(q);
    [p0, p1] = [p1, q];
  }
  curveTo(p1);
  parts.push(`L${at(p1.x, p1.y)}`);
  return parts.join(" ");
}
