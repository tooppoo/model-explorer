import Ajv2020 from "ajv/dist/2020";
import {
  alloyViewSchema,
  manifestSchema,
  quintViewSchema,
  type AlloyViewData,
  type ModelManifest,
  type QuintViewData,
} from "./contract";

/** Generated data that does not match the contract, or is internally inconsistent. */
export class DataValidationError extends Error {
  constructor(
    readonly subject: string,
    readonly problems: string[],
  ) {
    super(`${subject}: ${problems.join("; ")}`);
    this.name = "DataValidationError";
  }
}

const ajv = new Ajv2020({ allErrors: true, strict: true });

function parser<T>(schema: object, subject: string, integrity: (value: T) => string[] = () => []) {
  const validate = ajv.compile(schema);
  return (value: unknown): T => {
    if (!validate(value)) {
      const problems = (validate.errors ?? []).map(
        (e) => `${e.instancePath || "/"} ${e.message ?? "is invalid"}`,
      );
      throw new DataValidationError(subject, problems);
    }
    const problems = integrity(value as T);
    if (problems.length > 0) throw new DataValidationError(subject, problems);
    return value as T;
  };
}

function danglingRefs(kind: string, refs: Iterable<[string, string]>, known: Set<string>): string[] {
  const problems: string[] = [];
  for (const [owner, ref] of refs) {
    if (!known.has(ref)) problems.push(`${owner} refers to unknown ${kind} ${ref}`);
  }
  return problems;
}

function duplicateIds(ids: string[]): string[] {
  const seen = new Set<string>();
  return ids.filter((i) => (seen.has(i) ? true : (seen.add(i), false))).map((i) => `duplicate id ${i}`);
}

export const parseManifest = parser<ModelManifest>(manifestSchema, "manifest");

export const parseAlloyView = parser<AlloyViewData>(alloyViewSchema, "Alloy view", (d) => {
  const sigs = new Set(d.signatures.map((s) => s.id));
  const structural = new Set([...sigs, ...d.relations.map((r) => r.id)]);
  const paragraphs = new Set(d.paragraphs.map((p) => p.id));
  return [
    ...duplicateIds([...d.signatures, ...d.relations, ...d.paragraphs, ...d.commands].map((e) => e.id)),
    ...danglingRefs("signature", d.signatures.flatMap((s) => (s.parent ? [[s.id, s.parent]] : [])), sigs),
    ...danglingRefs("signature", d.relations.flatMap((r) => [[r.id, r.from], [r.id, r.to]] as [string, string][]), sigs),
    ...danglingRefs("element", d.paragraphs.flatMap((p) => p.references.map((r) => [p.id, r] as [string, string])), structural),
    ...danglingRefs("paragraph", d.commands.flatMap((c) => (c.target ? [[c.id, c.target]] : [])), paragraphs),
  ];
});

export const parseQuintView = parser<QuintViewData>(quintViewSchema, "Quint view", (d) => {
  const states = new Set(d.states.map((s) => s.id));
  const actions = new Set(d.actions.map((a) => a.id));
  return [
    ...duplicateIds([
      ...d.variables.map((v) => v.id),
      ...d.actions.map((a) => a.id),
      ...d.invariants.map((i) => i.id),
      ...d.states.map((s) => s.id),
      ...d.transitions.map((t) => t.id),
    ]),
    ...danglingRefs("state", d.transitions.flatMap((t) => [[t.id, t.from], [t.id, t.to]] as [string, string][]), states),
    ...danglingRefs("action", d.transitions.map((t) => [t.id, t.action] as [string, string]), actions),
  ];
});
