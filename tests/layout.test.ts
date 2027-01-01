import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { columns, edgePath, layoutGraph, type PlacedNode, type Point } from "../src/client/graph/layout";

describe("edgePath", () => {
  const pts = [
    { x: 0, y: 0 },
    { x: 30, y: 90 },
    { x: 0, y: 180 },
    { x: 40, y: 270 },
  ];

  it("draws straight segments through every point", () => {
    expect(edgePath(pts)).toBe("M0,0 L30,90 L0,180 L40,270");
  });

  it("keeps a curve's ends on the first and last point, so the arrowhead stays on the node", () => {
    const d = edgePath(pts, true);
    expect(d.startsWith("M0,0 ")).toBe(true);
    expect(d.endsWith(" L40,270")).toBe(true);
    expect(d).toContain("C");
  });

  it("draws a two-point edge straight even when curved", () => {
    expect(edgePath(pts.slice(0, 2), true)).toBe("M0,0 L30,90");
  });
});

describe("node sizes", () => {
  it("count wide (CJK) characters as two columns, so Japanese labels fit their boxes", () => {
    expect(columns("abcd")).toBe(4);
    expect(columns("蔵書1: 貸出中")).toBe(13);
    expect(columns("ｶﾅ")).toBe(2);
    const { nodes } = layoutGraph(
      [
        { id: "a", title: "abcdefgh", lines: [] },
        { id: "b", title: "貸出中の蔵書です", lines: [] },
      ],
      [],
    );
    expect(nodes[1]!.width).toBeGreaterThan(nodes[0]!.width * 1.6);
  });
});

describe("edge ends", () => {
  /** How far a point lies outside a node's box; 0 on its border and negative inside. */
  const outside = (n: PlacedNode, p: Point) => Math.max(Math.abs(p.x - n.x) - n.width / 2, Math.abs(p.y - n.y) - n.height / 2);

  const graph = fc.integer({ min: 1, max: 5 }).chain((n) => {
    const node = fc.integer({ min: 0, max: n - 1 });
    return fc.record({
      titles: fc.array(fc.string({ maxLength: 30 }), { minLength: n, maxLength: n }),
      lines: fc.array(fc.nat({ max: 3 }), { minLength: n, maxLength: n }),
      edges: fc.array(fc.oneof(fc.tuple(node, node), node.map((v): [number, number] => [v, v])), { maxLength: 10 }),
      rankdir: fc.constantFrom("LR" as const, "TB" as const),
      labels: fc.boolean(),
      rooted: fc.boolean(),
    });
  });

  it("lie on the border of the edge's nodes, and a self-loop and its label stay clear of every other node and loop", async () => {
    await fc.assert(
      fc.property(graph, ({ titles, lines, edges, rankdir, labels, rooted }) => {
        const placed = layoutGraph(
          titles.map((title, i) => ({ id: `n${i}`, title, lines: Array.from({ length: lines[i]! }, () => "line") })),
          edges.map(([a, b], i) => ({ id: `e${i}`, source: `n${a}`, target: `n${b}`, label: "label" })),
          rankdir,
          labels,
          rooted ? ["n0"] : [],
        );
        expect(placed.edges).toHaveLength(edges.length);
        const node = (id: string) => placed.nodes.find((n) => n.id === id)!;
        for (const e of placed.edges) {
          expect(outside(node(e.source), e.points[0]!)).toBeCloseTo(0, 3);
          expect(outside(node(e.target), e.points.at(-1)!)).toBeCloseTo(0, 3);
          if (e.source !== e.target) continue;
          expect(Math.max(...e.points.map((p) => outside(node(e.source), p)))).toBeGreaterThan(5);
          for (const n of placed.nodes) {
            if (n.id !== e.source) expect(Math.min(...e.points.map((p) => outside(n, p)))).toBeGreaterThan(0);
          }
        }
        const loops = placed.edges.filter((e) => e.source === e.target);
        expect(new Set(loops.map((e) => edgePath(e.points, true))).size).toBe(loops.length);
        for (const e of loops) for (const n of placed.nodes) expect(outside(n, e.labelAt)).toBeGreaterThan(0);
        expect(new Set(loops.map((e) => `${e.labelAt.x},${e.labelAt.y}`)).size).toBe(loops.length);
      }),
      { numRuns: 300 },
    );
  });
});
