/**
 * Display data contract (v0). Authoritative JSON Schemas for the generated
 * files under `public/data/`. `schemas/*.schema.json` are emitted from here
 * (`npm run generate:schemas`) for non-TypeScript consumers.
 *
 * Backward compatibility is not guaranteed while the version is 0.x.
 */
import type { FromSchema } from "json-schema-to-ts";

export const CONTRACT_VERSION = "0.1.0";

/** What a project id looks like; the names of its generated files start with it. */
export const PROJECT_ID = "^[a-z0-9-]+$";

const id = { type: "string", minLength: 1 } as const;
const text = { type: "string" } as const;
const nullableText = { type: ["string", "null"] } as const;
/** Name to show instead of the identifier, from an `@label` comment line; null shows the identifier. */
const displayName = { type: ["string", "null"], minLength: 1 } as const;

const span = {
  type: "object",
  description: "1-based inclusive line range in the model source.",
  additionalProperties: false,
  required: ["startLine", "endLine"],
  properties: {
    startLine: { type: "integer", minimum: 1 },
    endLine: { type: "integer", minimum: 1 },
  },
} as const;

/**
 * How an element entered the data:
 * - tool-output: structured output of the model tool (Alloy's parser and receipt, Quint IR / ITF)
 * - manual-annotation: hand-written auxiliary data in a project directory
 */
const origin = {
  enum: ["tool-output", "manual-annotation"],
} as const;

const source = {
  type: "object",
  additionalProperties: false,
  required: ["path", "moduleName", "sha256", "content"],
  properties: {
    path: id,
    moduleName: id,
    sha256: { type: "string", pattern: "^[0-9a-f]{64}$" },
    content: text,
  },
} as const;

/** A generator statement: stable id for clients to translate, and English text. */
const statement = {
  type: "object",
  additionalProperties: false,
  required: ["id", "text"],
  properties: { id: { type: "string", pattern: "^[a-z0-9.-]+$" }, text: { type: "string", minLength: 1 } },
} as const;

const generation = {
  type: "object",
  additionalProperties: false,
  required: ["generator", "tools", "checks", "notes"],
  properties: {
    generator: id,
    tools: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "version", "invocation"],
        properties: { name: id, version: id, invocation: id },
      },
    },
    checks: { type: "array", items: statement, description: "Consistency checks the generator performed and passed." },
    notes: { type: "array", items: statement, description: "What the data does and does not mean." },
  },
} as const;

const correspondence = {
  type: "object",
  description:
    "Hand-declared correspondence between elements of two views. Its existence is not evidence that the correspondence is semantically valid.",
  additionalProperties: false,
  required: ["localId", "targetView", "targetId", "label", "origin", "semanticStatus"],
  properties: {
    localId: id,
    targetView: { enum: ["alloy", "quint"] },
    targetId: id,
    label: id,
    origin: { const: "manual-annotation" },
    semanticStatus: { const: "unverified" },
  },
} as const;

const header = (kind: "alloy" | "quint") =>
  ({
    contractVersion: { const: CONTRACT_VERSION },
    modelId: { type: "string", pattern: PROJECT_ID },
    kind: { const: kind },
    title: id,
    source,
    generation,
    correspondences: { type: "array", items: correspondence },
  }) as const;

const headerRequired = [
  "contractVersion",
  "modelId",
  "kind",
  "title",
  "source",
  "generation",
  "correspondences",
] as const;

// ---------------------------------------------------------------- manifest

export const manifestSchema = {
  $id: "manifest.schema.json",
  title: "ModelExplorerManifest",
  type: "object",
  additionalProperties: false,
  required: ["contractVersion", "models"],
  properties: {
    contractVersion: { const: CONTRACT_VERSION },
    models: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "title", "description", "views"],
        properties: {
          id: { type: "string", pattern: PROJECT_ID },
          title: id,
          description: text,
          views: {
            type: "object",
            additionalProperties: false,
            description: "Paths relative to the manifest. A missing key means no data for that view.",
            properties: { alloy: id, quint: id },
          },
        },
      },
    },
  },
} as const;

// ------------------------------------------------------------------- alloy

const alloyMultiplicity = { enum: ["one", "lone", "some", "set"] } as const;

const alloyInstance = {
  type: "object",
  description: "Atoms of one Alloy solution mapped to their field tuples (Alloy receipt values, Int atoms omitted).",
  additionalProperties: {
    type: "object",
    additionalProperties: { type: "array", items: { type: "array", items: { type: "string" } } },
  },
} as const;

export const alloyViewSchema = {
  $id: "alloy-view.schema.json",
  title: "AlloyViewData",
  type: "object",
  additionalProperties: false,
  required: [...headerRequired, "signatures", "relations", "paragraphs", "commands"],
  properties: {
    ...header("alloy"),
    signatures: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "name", "displayName", "abstract", "multiplicity", "parent", "description", "span", "origin"],
        properties: {
          id,
          name: id,
          displayName,
          abstract: { type: "boolean" },
          multiplicity: alloyMultiplicity,
          parent: { ...nullableText, description: "Signature id this one extends." },
          description: nullableText,
          span,
          origin,
        },
      },
    },
    relations: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "name", "displayName", "from", "to", "multiplicity", "description", "span", "origin"],
        properties: {
          id,
          name: id,
          displayName,
          from: id,
          to: id,
          multiplicity: alloyMultiplicity,
          description: nullableText,
          span,
          origin,
        },
      },
    },
    paragraphs: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "kind", "name", "displayName", "description", "span", "references", "origin"],
        properties: {
          id,
          kind: { enum: ["fact", "pred", "assert"] },
          name: id,
          displayName,
          description: nullableText,
          span,
          references: {
            type: "array",
            items: id,
            description: "Signatures and relations whose names occur in the paragraph body (lexical, not semantic).",
          },
          origin,
        },
      },
    },
    commands: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "kind", "name", "displayName", "target", "source", "span", "scope", "outcome", "expect", "instance", "origin"],
        properties: {
          id,
          kind: { enum: ["run", "check"] },
          name: id,
          displayName,
          target: { ...nullableText, description: "Paragraph id the command runs or checks." },
          source: id,
          span,
          scope: { type: "array", items: text },
          outcome: {
            enum: ["instance-found", "no-instance-found", "counterexample-found", "no-counterexample-found"],
            description: "Result of the bounded analysis within scope. Never a proof beyond the scope.",
          },
          expect: {
            enum: [0, 1, null],
            description: "Declared `expect`: 1 = a solution (instance or counterexample) is expected, 0 = none, null = undeclared.",
          },
          instance: { anyOf: [alloyInstance, { type: "null" }] },
          origin,
        },
      },
    },
  },
} as const;

// ------------------------------------------------------------------- quint

const quintCheck = {
  oneOf: [
    {
      type: "object",
      additionalProperties: false,
      required: ["evidence", "outcome", "seed", "maxSamples", "maxSteps"],
      properties: {
        evidence: { const: "sampled-check" },
        outcome: { enum: ["no-violation-found", "violation-found"] },
        seed: id,
        maxSamples: { type: "integer", minimum: 1 },
        maxSteps: { type: "integer", minimum: 0 },
      },
    },
    {
      type: "object",
      additionalProperties: false,
      required: ["evidence"],
      properties: { evidence: { const: "not-checked" } },
    },
  ],
} as const;

export const quintViewSchema = {
  $id: "quint-view.schema.json",
  title: "QuintViewData",
  type: "object",
  additionalProperties: false,
  required: [...headerRequired, "variables", "actions", "invariants", "simulation", "states", "transitions"],
  properties: {
    ...header("quint"),
    variables: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "name", "displayName", "type", "description", "span", "origin"],
        properties: { id, name: id, displayName, type: id, description: nullableText, span, origin },
      },
    },
    actions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "name", "displayName", "role", "params", "guards", "updates", "description", "span", "origin"],
        properties: {
          id,
          name: id,
          displayName,
          role: { enum: ["init", "step", "action"] },
          params: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["name", "displayName", "type"],
              properties: { name: id, displayName, type: id },
            },
          },
          guards: { type: "array", items: text, description: "Conjuncts of a top-level all{} without assignments." },
          updates: { type: "array", items: text, description: "Assignment conjuncts (x' = e) of a top-level all{}." },
          description: nullableText,
          span,
          origin,
        },
      },
    },
    invariants: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "name", "displayName", "description", "span", "origin", "check"],
        properties: { id, name: id, displayName, description: nullableText, span, origin, check: quintCheck },
      },
    },
    simulation: {
      type: "object",
      description: "The single simulator run whose traces produced states and transitions.",
      additionalProperties: false,
      required: ["evidence", "invocation", "seed", "maxSamples", "maxSteps", "traceCount", "stepCount"],
      properties: {
        evidence: { const: "observed-execution" },
        invocation: id,
        seed: id,
        maxSamples: { type: "integer", minimum: 1 },
        maxSteps: { type: "integer", minimum: 0 },
        traceCount: { type: "integer", minimum: 0 },
        stepCount: { type: "integer", minimum: 0 },
      },
    },
    states: {
      type: "array",
      description: "Distinct states observed in the simulation traces. Unobserved states may exist.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "label", "labelLines", "initial", "values", "observedCount", "origin"],
        properties: {
          id,
          label: { ...id, description: "Name derived from the values; unique within the view." },
          labelLines: {
            type: "array",
            minItems: 1,
            items: { type: "string", minLength: 1 },
            description: "The label broken into one entry per line: one per key of grouped maps, one per other variable.",
          },
          initial: { type: "boolean" },
          values: { type: "object", additionalProperties: { type: "string" } },
          observedCount: { type: "integer", minimum: 1 },
          origin,
        },
      },
    },
    transitions: {
      type: "array",
      description: "Distinct observed steps. An action absent here was not observed; it is not shown to be disabled.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "from", "to", "action", "args", "observedCount", "origin"],
        properties: {
          id,
          from: id,
          to: id,
          action: id,
          args: { type: "object", additionalProperties: { type: "string" } },
          observedCount: { type: "integer", minimum: 1 },
          origin,
        },
      },
    },
  },
} as const;

export type ModelManifest = FromSchema<typeof manifestSchema>;
export type AlloyViewData = FromSchema<typeof alloyViewSchema>;
export type QuintViewData = FromSchema<typeof quintViewSchema>;
export type ViewKind = "alloy" | "quint";

export type AlloySignature = AlloyViewData["signatures"][number];
export type AlloyRelation = AlloyViewData["relations"][number];
export type AlloyParagraph = AlloyViewData["paragraphs"][number];
export type AlloyCommand = AlloyViewData["commands"][number];
export type QuintVariable = QuintViewData["variables"][number];
export type QuintAction = QuintViewData["actions"][number];
export type QuintInvariant = QuintViewData["invariants"][number];
export type QuintState = QuintViewData["states"][number];
export type QuintTransition = QuintViewData["transitions"][number];
export type Correspondence = AlloyViewData["correspondences"][number];
export type Span = AlloySignature["span"];

export const schemas = [manifestSchema, alloyViewSchema, quintViewSchema] as const;
