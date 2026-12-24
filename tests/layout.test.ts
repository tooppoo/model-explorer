import { describe, expect, it } from "vitest";
import { columns, edgePath, layoutGraph } from "../src/client/graph/layout";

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
