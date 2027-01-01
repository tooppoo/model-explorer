import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { expectationMet } from "../src/client/state/explorer";
import { schemas } from "../src/shared/contract";
import { DataValidationError, parseAlloyView, parseManifest, parseQuintView } from "../src/shared/validate";

const read = (path: string): unknown => JSON.parse(readFileSync(path, "utf-8"));

describe("generated data in public/data", () => {
  const manifest = parseManifest(read("public/data/manifest.json"));

  it("lists the projects of rhizome.json in order, each with both views", () => {
    const { projects } = read("rhizome.json") as { projects: string[] };
    expect(projects.length).toBeGreaterThan(1);
    expect(manifest.models.map((m) => [m.id, Object.keys(m.views).sort()])).toEqual(
      projects.map((dir) => [(read(`${dir}/model.json`) as { id: string }).id, ["alloy", "quint"]]),
    );
  });

  for (const model of manifest.models) {
    it(`${model.id}: Alloy view satisfies the contract and is internally consistent`, () => {
      const view = parseAlloyView(read(`public/data/${model.views.alloy}`));
      expect(view.modelId).toBe(model.id);
    });

    it(`${model.id}: Quint view satisfies the contract and is internally consistent`, () => {
      const view = parseQuintView(read(`public/data/${model.views.quint}`));
      expect(view.modelId).toBe(model.id);
    });

    it(`${model.id}: every Alloy command meets its declared expectation`, () => {
      const view = parseAlloyView(read(`public/data/${model.views.alloy}`));
      const unmet = view.commands.filter((c) => expectationMet(c) === false).map((c) => c.source);
      expect(unmet).toEqual([]);
    });

    it(`${model.id}: no sampled Quint run violates an invariant`, () => {
      const view = parseQuintView(read(`public/data/${model.views.quint}`));
      expect(view.invariants.length).toBeGreaterThan(0);
      expect(view.invariants.filter((i) => i.check.evidence !== "sampled-check" || i.check.outcome !== "no-violation-found")).toEqual([]);
    });

    it(`${model.id}: correspondences resolve in both views`, () => {
      const alloy = parseAlloyView(read(`public/data/${model.views.alloy}`));
      const quint = parseQuintView(read(`public/data/${model.views.quint}`));
      const alloyIds = new Set([...alloy.signatures, ...alloy.relations, ...alloy.paragraphs].map((e) => e.id));
      const quintIds = new Set([...quint.variables, ...quint.actions, ...quint.invariants].map((e) => e.id));
      for (const c of alloy.correspondences) {
        expect(alloyIds).toContain(c.localId);
        expect(quintIds).toContain(c.targetId);
      }
      for (const c of quint.correspondences) {
        expect(quintIds).toContain(c.localId);
        expect(alloyIds).toContain(c.targetId);
      }
    });
  }
});

describe("validation rejects inconsistent data", () => {
  const quint = read("public/data/library-lending.quint.json") as { transitions: { to: string }[] };

  it("reports a transition to an unknown state", () => {
    const broken = structuredClone(quint);
    broken.transitions[0]!.to = "state:999";
    expect(() => parseQuintView(broken)).toThrow(DataValidationError);
  });

  it("reports any element declared twice", () => {
    const alloy = read("public/data/library-lending.alloy.json") as Record<"signatures" | "relations" | "paragraphs" | "commands", unknown[]>;
    for (const kind of ["signatures", "relations", "paragraphs", "commands"] as const) {
      const broken = structuredClone(alloy);
      broken[kind].push(broken[kind][0]);
      expect(() => parseAlloyView(broken), kind).toThrow(DataValidationError);
    }
  });

  it("reports a schema violation", () => {
    expect(() => parseManifest({ contractVersion: "9.9.9", models: [] })).toThrow(DataValidationError);
  });
});

describe("schemas/*.schema.json", () => {
  it("are up to date with src/shared/contract.ts (npm run generate:schemas)", () => {
    for (const schema of schemas) {
      const emitted = read(`schemas/${schema.$id}`);
      expect(emitted).toEqual({ $schema: "https://json-schema.org/draft/2020-12/schema", ...schema });
    }
  });
});
