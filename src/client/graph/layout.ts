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

const CHAR = 7.4;
const LINE = 16;
const PAD = 12;

function nodeSize(n: GraphNode): { width: number; height: number } {
  const longest = Math.max(n.title.length + (n.tag ? n.tag.length + 3 : 0), ...n.lines.map((l) => l.length));
  return { width: Math.max(80, longest * CHAR + 2 * PAD), height: (1 + n.lines.length) * LINE + PAD };
}

/** Layered layout. Edges with unknown endpoints are skipped; validated data has none. */
export function layoutGraph(
  nodes: GraphNode[],
  edges: GraphEdge[],
  rankdir: "LR" | "TB" = "LR",
  reserveLabelSpace = true,
  roots: string[] = [],
): Layout {
  const g = new Graph({ multigraph: true });
  g.setGraph({ rankdir, acyclicer: "greedy", nodesep: 40, ranksep: 90, edgesep: 20, marginx: 20, marginy: 20 });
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
    g.setEdge(v, w, reserveLabelSpace ? { width: e.label.length * CHAR * 0.9, height: LINE, labelpos: "c" } : {}, e.id);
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
