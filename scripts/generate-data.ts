#!/usr/bin/env node
/**
 * Generate Model Explorer display JSON from the projects listed in rhizome.json.
 *
 * For every project directory's model.json this runs the model tools, extracts the
 * structure, and writes public/data/<id>.alloy.json, public/data/<id>.quint.json
 * and public/data/manifest.json.
 *
 * Sources of each piece of data:
 *   Alloy  - Alloy's parser, through scripts/alloy/AlloyStructure.java (tool-output):
 *            signatures, fields, multiplicities, extends, spans, paragraphs and
 *            the references they resolve to. `alloy exec` receipt (tool-output):
 *            command outcomes and instances. Comments above declarations:
 *            descriptions and `@label` display names.
 *   Quint  - `quint parse` IR + source map (tool-output): variables, actions,
 *            guards/updates, spans. `quint run --mbt` ITF traces (tool-output):
 *            observed states and transitions. `quint run --invariant` per
 *            invariant: sampled-check outcome.
 *   Manual - <root>/<name>/<correspondences file>: hand-declared correspondences.
 *
 * Exit codes are listed by --help. Runs on Node's own TypeScript support with no
 * dependencies; Alloy's parser runs on the JDK named in mise.toml.
 */
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  CONTRACT_VERSION,
  PROJECT_ID,
  type AlloyCommand,
  type AlloyParagraph,
  type AlloyRelation,
  type AlloySignature,
  type AlloyViewData,
  type ModelManifest,
  type QuintAction,
  type QuintInvariant,
  type QuintState,
  type QuintTransition,
  type QuintVariable,
  type QuintViewData,
  type Span,
} from "../src/shared/contract.ts";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const GENERATOR = "scripts/generate-data.ts";
/** Lists the project directories, relative to the root, in the order the explorer offers them. */
const PROJECTS_FILE = "rhizome.json";
const ENVELOPE_VERSION = "1";

type Category = "usage" | "input" | "environment" | "filesystem" | "internal";
const EXIT: Record<Category, number> = { usage: 2, input: 3, environment: 4, filesystem: 5, internal: 70 };
const EXIT_MEANINGS: [number, string][] = [
  [0, "success"],
  [EXIT.usage, "usage error"],
  [EXIT.input, "invalid model or config"],
  [EXIT.environment, "missing or failing tool"],
  [EXIT.filesystem, "file-system failure"],
  [EXIT.internal, "internal error"],
];

/** A JSON value as the model tools write it. */
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

export class GenerationError extends Error {
  readonly code: string;
  readonly category: Category;
  readonly recovery: string | null;
  readonly path: string | null;
  readonly line: number | null;

  constructor(code: string, category: Category, message: string, recovery: string | null = null, path: string | null = null, line: number | null = null) {
    super(message);
    this.code = code;
    this.category = category;
    this.recovery = recovery;
    this.path = path;
    this.line = line;
  }
}

function unsupported(path: string, line: number, what: string): GenerationError {
  return new GenerationError(
    "MODEL_UNSUPPORTED_CONSTRUCT",
    "input",
    `The explorer does not show ${what}.`,
    `Rewrite the construct within the supported subset (see README) or extend ${GENERATOR}.`,
    path,
    line,
  );
}

// ---------------------------------------------------------------- utilities

/** A text file with its line endings normalized to `\n`. */
function readText(path: string): string {
  return readFileSync(path, "utf8").replace(/\r\n?/g, "\n");
}

function rel(path: string): string {
  return relative(ROOT, path).split("\\").join("/");
}

function lineOf(text: string, index: number): number {
  let line = 1;
  for (let i = text.indexOf("\n"); i !== -1 && i < index; i = text.indexOf("\n", i + 1)) line++;
  return line;
}

const LABEL_LINE = /^@label\s+(?:([A-Za-z_][\p{L}\p{N}_]*)\s*=\s*)?(\S.*?)\s*$/u;

/** The comment directly above a declaration: its description and `@label` display names. */
export interface Doc {
  description: string | null;
  displayName: string | null;
  members: Record<string, string>;
}

/**
 * Read the contiguous comment lines directly above a 1-based line.
 *
 * `@label <text>` names the declaration; `@label <member> = <text>` names one of
 * `members` (a variant or parameter). Other lines form the description.
 */
export function docAbove(lines: string[], startLine: number, markers: string[], path: string, members: string[] = []): Doc {
  const found: [number, string][] = [];
  for (let i = startLine - 2; i >= 0; i--) {
    const stripped = lines[i].trim();
    const marker = markers.find((m) => stripped.startsWith(m));
    if (marker === undefined) break;
    found.push([i + 1, stripped.slice(marker.length).trim()]);
  }
  const allowed = new Set(members);
  const description: string[] = [];
  let own: string | null = null;
  const named: Record<string, string> = {};
  const invalid = (line: number, message: string, recovery: string) => new GenerationError("MODEL_INVALID_LABEL", "input", message, recovery, path, line);

  for (const [line, body] of found.reverse()) {
    if (!body.startsWith("@label")) {
      description.push(body);
      continue;
    }
    const m = LABEL_LINE.exec(body);
    if (m === null) throw invalid(line, "An `@label` line needs a name after it.", "Write `@label <name>` or `@label <member> = <name>`.");
    const [, member, label] = m;
    if (member === undefined) {
      if (own !== null) throw invalid(line, "The declaration has more than one `@label`.", "Keep one `@label <name>` line.");
      own = label;
    } else if (!allowed.has(member)) {
      const known = [...allowed].sort().join(", ") || "none";
      throw invalid(line, `\`${member}\` is not a variant or parameter of this declaration (known: ${known}).`, "Fix the name before `=`.");
    } else if (member in named) {
      throw invalid(line, `\`${member}\` has more than one \`@label\`.`, "Keep one `@label` line per name.");
    } else {
      named[member] = label;
    }
  }
  return { description: description.join(" ") || null, displayName: own, members: named };
}

function runTool(argv: string[], tool: string, cwd?: string): SpawnSyncReturns<string> {
  const proc = spawnSync(argv[0], argv.slice(1), { cwd, encoding: "utf8", maxBuffer: 1 << 30 });
  if ((proc.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
    throw new GenerationError("TOOL_NOT_FOUND", "environment", `${tool} could not be started (${argv[0]}).`, installHint(tool));
  }
  if (proc.error) throw proc.error;
  return proc;
}

function installHint(tool: string): string {
  switch (tool) {
    case "alloy":
      return "Run `mise install`, or put `alloy` on PATH or set ALLOY_BIN.";
    case "alloy-jar":
      return "Run `mise install`, or set ALLOY_JAR to Alloy's org.alloytools.alloy.dist.jar.";
    case "java":
      return "Run `mise install`, or put a JDK's `java` on PATH.";
    default:
      return "Run `npm ci` so that node_modules/.bin/quint exists.";
  }
}

function exitStatus(proc: SpawnSyncReturns<string>): string {
  return proc.status === null ? `signal ${proc.signal}` : String(proc.status);
}

function toolFailed(tool: string, proc: SpawnSyncReturns<string>, path: string): GenerationError {
  const detail = (proc.stderr || proc.stdout).trim().split("\n").slice(-5);
  return new GenerationError(
    "TOOL_FAILED",
    "input",
    `${tool} exited with ${exitStatus(proc)}: ${detail.join(" | ")}`,
    `Fix the model so that ${tool} accepts it, then run again.`,
    path || null,
  );
}

/** The executable `name` found on PATH, like a shell lookup. */
function which(name: string): string | null {
  for (const dir of (process.env.PATH ?? "").split(delimiter).filter(Boolean)) {
    const candidate = join(dir, name);
    try {
      accessSync(candidate, constants.X_OK);
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // not here
    }
  }
  return null;
}

function findAlloy(): string {
  const found = process.env.ALLOY_BIN || which("alloy");
  if (!found) throw new GenerationError("TOOL_NOT_FOUND", "environment", "Alloy CLI not found.", installHint("alloy"));
  return found;
}

const ALLOY_JAR_NAME = "org.alloytools.alloy.dist.jar";
const ALLOY_STRUCTURE = join(ROOT, "scripts", "alloy", "AlloyStructure.java");

/** Alloy's jar: ALLOY_JAR, or the one installed beside the `alloy` launcher (<prefix>/lib/app/). */
function findAlloyJar(): string {
  let jar = process.env.ALLOY_JAR;
  if (!jar) {
    const launcher = findAlloy();
    const real = existsSync(launcher) ? realpathSync(launcher) : resolve(launcher);
    jar = join(dirname(dirname(real)), "lib", "app", ALLOY_JAR_NAME);
  }
  if (!existsSync(jar) || !statSync(jar).isFile()) {
    throw new GenerationError("TOOL_NOT_FOUND", "environment", `Alloy's jar was not found at ${jar}.`, installHint("alloy-jar"));
  }
  return jar;
}

function findJava(): string {
  const found = which("java");
  if (!found) throw new GenerationError("TOOL_NOT_FOUND", "environment", "Java (a JDK) not found.", installHint("java"));
  return found;
}

function findQuint(): string {
  const local = join(ROOT, "node_modules", ".bin", "quint");
  if (!existsSync(local)) throw new GenerationError("TOOL_NOT_FOUND", "environment", "Quint CLI not found.", installHint("quint"));
  return local;
}

function toolVersion(argv: string[], tool: string): string {
  const proc = runTool(argv, tool);
  if (proc.status !== 0) throw toolFailed(tool, proc, "");
  return proc.stdout.trim().split("\n").at(-1)!.trim();
}

type Statement = { id: string; text: string };

/** Generation checks/notes: a stable id (for translation by clients) and English text. */
function statements(...items: [string, string][]): Statement[] {
  return items.map(([id, text]) => ({ id, text }));
}

function sourceInfo(path: string, moduleName: string): AlloyViewData["source"] {
  const content = readText(path);
  return { path: rel(path), moduleName, sha256: createHash("sha256").update(content, "utf8").digest("hex"), content };
}

// -------------------------------------------------------------------- Alloy

type Multiplicity = AlloySignature["multiplicity"];

/** What AlloyStructure.java prints: the file's declarations as Alloy's parser resolves them. */
export interface ParsedAlloy {
  moduleName: string | null;
  opens: { name: string; line: number }[];
  lets: { line: number }[];
  sigs: {
    name: string;
    abstract: boolean;
    multiplicity: Multiplicity;
    parent: string | null;
    subset: boolean;
    variable: boolean;
    enum: boolean;
    signatureFacts: number;
    span: Span;
  }[];
  fields: { owner: string; name: string; multiplicity: Multiplicity | null; to: string | null; type: string; variable: boolean; span: Span }[];
  paragraphs: { kind: "fact" | "pred" | "fun" | "assert"; name: string | null; span: Span; references: ({ sig: string } | { owner: string; field: string })[] }[];
  commands: { kind: "run" | "check"; name: string; target: string | null; expect: number | null; span: Span }[];
}

/** A command as the source declares it, before Alloy runs it. */
interface DeclaredCommand {
  kind: AlloyCommand["kind"];
  name: string;
  target: string | null;
  expect: AlloyCommand["expect"];
  displayName: string | null;
  span: Span;
}

export interface ExtractedAlloy {
  moduleName: string;
  signatures: AlloySignature[];
  relations: AlloyRelation[];
  paragraphs: AlloyParagraph[];
  commands: DeclaredCommand[];
}

/** The file's structure as Alloy's parser resolves it (see AlloyStructure.java). */
export function parseAlloy(modelPath: string, relPath: string): ParsedAlloy {
  const proc = runTool([findJava(), "-cp", findAlloyJar(), ALLOY_STRUCTURE, modelPath], "java");
  if (proc.status !== 0) {
    const detail = proc.stderr.trim().split("\n");
    const message = detail.reverse().find((l) => !l.startsWith("Picked up JAVA_TOOL_OPTIONS")) ?? "";
    const m = /^line (\d+): (.*)/.exec(message);
    throw new GenerationError(
      "TOOL_FAILED",
      "input",
      `Alloy's parser rejected the model: ${m ? m[2] : message}`,
      "Fix the model so that Alloy accepts it, then run again.",
      relPath,
      m ? Number(m[1]) : null,
    );
  }
  return JSON.parse(proc.stdout) as ParsedAlloy;
}

/** Map Alloy's parse to view elements, stopping at constructs the explorer cannot show. */
export function extractAlloy(relPath: string, text: string, parsed: ParsedAlloy): ExtractedAlloy {
  const lines = text.split("\n");
  const doc = (line: number) => docAbove(lines, line, ["//", "--"], relPath);
  const reject = (line: number, what: string) => unsupported(relPath, line, what);

  for (const o of parsed.opens) throw reject(o.line, `\`open\` declarations (${o.name})`);
  for (const x of parsed.lets) throw reject(x.line, "`let` declarations");

  const sigNames = new Set(parsed.sigs.map((s) => s.name));
  const signatures: AlloySignature[] = parsed.sigs.map((s) => {
    const line = s.span.startLine;
    if (s.enum) throw reject(line, "`enum` declarations");
    if (s.variable) throw reject(line, "mutable (`var`) signatures");
    if (s.subset) throw reject(line, "subset (`in`) signatures");
    if (s.signatureFacts) throw reject(line, "signature facts");
    if (s.parent && !sigNames.has(s.parent)) throw reject(line, `extending a signature not declared in this file (${s.parent})`);
    const d = doc(line);
    return {
      id: `sig:${s.name}`,
      name: s.name,
      displayName: d.displayName,
      abstract: s.abstract,
      multiplicity: s.multiplicity,
      parent: s.parent ? `sig:${s.parent}` : null,
      description: d.description,
      span: s.span,
      origin: "tool-output",
    };
  });

  const relations: AlloyRelation[] = parsed.fields.map((f) => {
    const line = f.span.startLine;
    if (f.variable) throw reject(line, "mutable (`var`) fields");
    if (f.multiplicity === null || f.to === null || !sigNames.has(f.to)) {
      throw reject(line, `field types other than a signature of this file (\`${f.type}\`)`);
    }
    const d = doc(line);
    return {
      id: `field:${f.owner}.${f.name}`,
      name: f.name,
      displayName: d.displayName,
      from: `sig:${f.owner}`,
      to: `sig:${f.to}`,
      multiplicity: f.multiplicity,
      description: d.description,
      span: f.span,
      origin: "tool-output",
    };
  });

  // Listed as signatures, then fields, each in declaration order.
  const referenceOrder = [...signatures, ...relations].map((x) => x.id);
  const paragraphs: AlloyParagraph[] = parsed.paragraphs.map((p) => {
    const line = p.span.startLine;
    if (p.kind === "fun") throw reject(line, "`fun` declarations");
    const name = p.name ?? `${p.kind}@L${line}`;
    const found = new Set(p.references.map((r) => ("sig" in r ? `sig:${r.sig}` : `field:${r.owner}.${r.field}`)));
    const d = doc(line);
    return {
      id: `${p.kind}:${name}`,
      kind: p.kind,
      name,
      displayName: d.displayName,
      description: d.description,
      span: p.span,
      references: referenceOrder.filter((i) => found.has(i)),
      origin: "tool-output",
    };
  });

  const paragraphIds = new Map(paragraphs.map((p) => [`${p.kind}:${p.name}`, p.id]));
  const commands = parsed.commands.map((c): DeclaredCommand => {
    const wanted = c.kind === "run" ? "pred" : "assert";
    const target = c.target === null ? null : paragraphIds.get(`${wanted}:${c.target}`);
    if (target === undefined) throw reject(c.span.startLine, `commands whose target is not a ${wanted} in this file`);
    return {
      kind: c.kind,
      name: c.name,
      target,
      expect: c.expect === null ? null : c.expect >= 1 ? 1 : 0,
      displayName: doc(c.span.startLine).displayName,
      span: c.span,
    };
  });

  return {
    moduleName: parsed.moduleName ?? basename(relPath, extname(relPath)),
    signatures,
    relations,
    paragraphs,
    commands,
  };
}

/** The parts of `alloy exec`'s receipt.json the explorer reads. */
interface AlloyReceipt {
  commands: Record<string, { type: string; source: string; overall?: number; scopes?: string[]; solution?: { instances: { values: JsonObject }[] }[] | null }>;
}

function runAlloy(modelPath: string, relPath: string, workdir: string): AlloyReceipt {
  const outDir = join(workdir, "alloy-out");
  const proc = runTool([findAlloy(), "exec", "-f", "-q", "-c", "*", "-t", "json", "-o", outDir, modelPath], "alloy");
  const receipt = join(outDir, "receipt.json");
  // Exit 1 with a receipt means a command missed its `expect`; the outcome is still reported.
  const unmet = proc.status === 1 && (proc.stdout + proc.stderr).includes("against expectation");
  if ((proc.status !== 0 && !unmet) || !existsSync(receipt)) throw toolFailed("alloy", proc, relPath);
  return JSON.parse(readText(receipt)) as AlloyReceipt;
}

/** Attach the receipt's outcome and first instance to each command; return them with the checks done. */
function alloyOutcomes(extracted: ExtractedAlloy, receipt: AlloyReceipt, relPath: string): [AlloyCommand[], Statement[]] {
  const commands = extracted.commands.map((c, i): AlloyCommand => {
    const t = Object.hasOwn(receipt.commands, c.name) ? receipt.commands[c.name] : undefined;
    if (t === undefined || t.type !== c.kind) {
      throw new GenerationError("TOOL_OUTPUT_UNEXPECTED", "internal", `The Alloy receipt has no ${c.kind} command named ${c.name}.`, null, relPath, c.span.startLine);
    }
    const solutions = t.solution ?? [];
    const found = solutions.length > 0;
    const outcome = c.kind === "run" ? (found ? "instance-found" : "no-instance-found") : found ? "counterexample-found" : "no-counterexample-found";
    const scope = [...((t.overall ?? -1) >= 0 ? [`default ${t.overall}`] : []), ...(t.scopes ?? [])];
    return {
      id: `cmd:${i}`,
      kind: c.kind,
      name: c.name,
      displayName: c.displayName,
      target: c.target,
      source: t.source,
      span: c.span,
      scope,
      outcome,
      expect: c.expect,
      instance: found ? (alloyInstance(solutions[0].instances[0].values) as AlloyCommand["instance"]) : null,
      origin: "tool-output",
    };
  });
  return [commands, statements(["alloy.commands-executed", "Every command in the file was executed by Alloy."])];
}

/** The instance's atoms (`Name$n`) with their field values. */
function alloyInstance(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([atom]) => /\$\d+$/.test(atom)));
}

interface ModelConfig {
  id: string;
  title: string;
  description: string;
  alloy: { source: string };
  quint: {
    source: string;
    init: string;
    step: string;
    invariants: string[];
    /** `traces`: how many samples to show as the state graph; every sample when omitted. */
    simulation: { seed: string | number; maxSamples: number; maxSteps: number; traces?: number };
  };
  correspondences?: string;
}

function buildAlloyView(modelDir: string, config: ModelConfig, workdir: string): AlloyViewData {
  const path = join(modelDir, config.alloy.source);
  const relPath = rel(path);
  const extracted = extractAlloy(relPath, readText(path), parseAlloy(path, relPath));
  const receipt = runAlloy(path, relPath, workdir);
  const [commands, checks] = alloyOutcomes(extracted, receipt, relPath);
  return {
    contractVersion: CONTRACT_VERSION,
    modelId: config.id,
    kind: "alloy",
    title: config.title,
    source: sourceInfo(path, extracted.moduleName),
    generation: {
      generator: GENERATOR,
      tools: [{ name: "alloy", version: toolVersion([findAlloy(), "version"], "alloy"), invocation: "alloy exec -c '*' -t json" }],
      checks,
      notes: statements(
        ["alloy.structure-from-parser", "Signatures, fields, paragraphs and their spans come from Alloy's parser."],
        ["descriptions-from-comments", "Descriptions and display names come from the comment lines directly above each declaration; `@label` lines give the display names."],
        ["alloy.references-resolved", "Paragraph references are the signatures and fields a paragraph names, as Alloy resolves them; predicates it calls are not followed."],
        ["alloy.bounded-scope", "Command outcomes hold only within the stated scope."],
      ),
    },
    correspondences: [],
    signatures: extracted.signatures,
    relations: extracted.relations,
    paragraphs: extracted.paragraphs,
    commands,
  };
}

// -------------------------------------------------------------------- Quint

/** An IR node: the parts of `quint parse` output the explorer reads. */
type IrNode = JsonObject;

class SourceMap {
  private readonly map: Record<string, [unknown, { index: number }, { index: number }]>;
  private readonly text: string;

  constructor(raw: { map: SourceMap["map"] }, text: string) {
    this.map = raw.map;
    this.text = text;
  }

  /** Min start / max end character index (end inclusive) over every id in the subtree. */
  private extent(node: Json): [number, number] {
    let lo: number | null = null;
    let hi: number | null = null;
    for (const id of collectIds(node)) {
      const loc = this.map[String(id)];
      if (loc === undefined) continue;
      lo = lo === null ? loc[1].index : Math.min(lo, loc[1].index);
      hi = hi === null ? loc[2].index : Math.max(hi, loc[2].index);
    }
    if (lo === null || hi === null) throw new GenerationError("TOOL_OUTPUT_UNEXPECTED", "internal", "Quint source map lacks a node.");
    return [lo, hi];
  }

  slice(node: Json): string {
    const [lo, hi] = this.extent(node);
    return this.text.slice(lo, hi + 1).replace(/\s+/g, " ").trim();
  }

  span(node: Json): Span {
    const [lo, hi] = this.extent(node);
    return { startLine: lineOf(this.text, lo), endLine: lineOf(this.text, hi) };
  }
}

function* collectIds(node: Json): Generator<number> {
  if (Array.isArray(node)) {
    for (const v of node) yield* collectIds(v);
  } else if (isObject(node)) {
    if (Number.isInteger(node.id)) yield node.id as number;
    for (const v of Object.values(node)) yield* collectIds(v);
  }
}

function isObject(v: Json | undefined): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function quintAction(decl: IrNode, sm: SourceMap, role: QuintAction["role"], doc: (line: number, members?: string[]) => Doc): QuintAction {
  const expr = decl.expr as IrNode;
  const params: { name: string; displayName: string | null; type: string }[] = [];
  let body = expr;
  if (expr.kind === "lambda") {
    body = expr.expr as IrNode;
    const sigArgs = (isObject(decl.typeAnnotation) && (decl.typeAnnotation.args as Json[] | undefined)) || [];
    (expr.params as IrNode[]).forEach((p, i) => {
      const annotation = p.typeAnnotation || (i < sigArgs.length ? sigArgs[i] : null);
      params.push({ name: p.name as string, displayName: null, type: annotation ? sm.slice(annotation) : "?" });
    });
  }
  const guards: string[] = [];
  const updates: string[] = [];
  if (body.kind === "app" && body.opcode === "actionAll") {
    for (const arg of body.args as IrNode[]) {
      (arg.kind === "app" && arg.opcode === "assign" ? updates : guards).push(sm.slice(arg));
    }
  }
  const span = sm.span(decl);
  const actionDoc = doc(span.startLine, params.map((p) => p.name));
  for (const p of params) p.displayName = actionDoc.members[p.name] ?? null;
  return {
    id: `action:${decl.name}`,
    name: decl.name as string,
    displayName: actionDoc.displayName,
    role,
    params,
    guards,
    updates,
    description: actionDoc.description,
    span,
    origin: "tool-output",
  };
}

function isVariant(v: JsonObject): v is { tag: string; value: Json } {
  const keys = Object.keys(v);
  return keys.length === 2 && "tag" in v && "value" in v;
}

function isUnit(v: Json): boolean {
  return isObject(v) && Array.isArray(v["#tup"]) && v["#tup"].length === 0;
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Render an ITF value in Quint-like syntax. */
export function formatItf(v: Json): string {
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") return String(v);
  if (typeof v === "string") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(formatItf).join(", ")}]`;
  if (isObject(v)) {
    if ("#bigint" in v) return v["#bigint"] as string;
    if ("#map" in v) {
      const items = [...(v["#map"] as [Json, Json][])].sort(([a], [b]) => compareStrings(canonical(a), canonical(b)));
      return `Map(${items.map(([k, x]) => `${formatItf(k)} -> ${formatItf(x)}`).join(", ")})`;
    }
    if ("#set" in v) return `Set(${[...(v["#set"] as Json[])].sort((a, b) => compareStrings(canonical(a), canonical(b))).map(formatItf).join(", ")})`;
    if ("#tup" in v) return `(${(v["#tup"] as Json[]).map(formatItf).join(", ")})`;
    if ("#unserializable" in v) return String(v["#unserializable"]);
    if (isVariant(v)) return isUnit(v.value) ? v.tag : `${v.tag}(${formatItf(v.value)})`;
    return `{ ${Object.entries(v).map(([k, x]) => `${k}: ${formatItf(x)}`).join(", ")} }`;
  }
  throw new GenerationError("TOOL_OUTPUT_UNEXPECTED", "internal", `Unknown ITF value ${JSON.stringify(v)}.`);
}

function normalizeItf(v: Json): Json {
  if (Array.isArray(v)) return v.map(normalizeItf);
  if (isObject(v)) {
    if ("#map" in v) {
      const entries = (v["#map"] as [Json, Json][]).map(([k, x]): Json => [normalizeItf(k), normalizeItf(x)]);
      return { "#map": entries.sort((a, b) => compareStrings(canonical(a), canonical(b))) };
    }
    if ("#set" in v) return { "#set": (v["#set"] as Json[]).map(normalizeItf).sort((a, b) => compareStrings(canonical(a), canonical(b))) };
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, normalizeItf(x)]));
  }
  return v;
}

/** One string per value, equal for equal values: JSON with sorted keys. */
function canonical(v: Json): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(", ")}]`;
  if (isObject(v)) {
    const keys = Object.keys(v).sort(compareStrings);
    return `{${keys.map((k) => `${JSON.stringify(k)}: ${canonical(v[k])}`).join(", ")}}`;
  }
  return JSON.stringify(v);
}

/** One state of an ITF trace from `quint run --mbt`. */
export type ItfState = { [variable: string]: Json } & { "mbt::actionTaken": string; "mbt::nondetPicks"?: { [name: string]: Json } };

/** Names a state from its normalized variable values, as groups of entries. */
export type StateLabeler = (values: { [variable: string]: Json }) => string[][];

/**
 * Aggregate MBT ITF traces into distinct observed states and transitions.
 *
 * Every ITF state carries `mbt::actionTaken` and `mbt::nondetPicks`. The first
 * state of each trace is initial; each later state is reached by one step.
 * `label` names a state from its normalized variable values, as groups of
 * entries (see `stateLabeler`). A state gets the one-line `label` and the
 * same entries as `labelLines`; both are made unique by appending the state
 * number when two states would share a label.
 */
export function buildStateGraph(
  traces: ItfState[][],
  varNames: string[],
  actionIds: Record<string, string>,
  label: StateLabeler,
): [QuintState[], QuintTransition[], number] {
  const states = new Map<string, QuintState>();
  const transitions = new Map<string, QuintTransition>();
  let steps = 0;

  const stateId = (itfState: ItfState, initial: boolean): string => {
    const values = Object.fromEntries(varNames.map((name) => [name, normalizeItf(itfState[name])]));
    const key = canonical(values);
    let entry = states.get(key);
    if (entry === undefined) {
      const groups = label(values);
      entry = {
        id: `state:${states.size}`,
        label: labelText(groups),
        labelLines: groups.flat(),
        initial: false,
        values: Object.fromEntries(varNames.map((name) => [name, formatItf(values[name])])),
        observedCount: 0,
        origin: "tool-output",
      };
      states.set(key, entry);
    }
    entry.observedCount += 1;
    entry.initial ||= initial;
    return entry.id;
  };

  for (const trace of traces) {
    let previous: string | null = null;
    trace.forEach((itfState, index) => {
      const current = stateId(itfState, index === 0);
      if (previous !== null) {
        const taken = itfState["mbt::actionTaken"];
        if (!Object.hasOwn(actionIds, taken)) {
          throw new GenerationError("TOOL_OUTPUT_UNEXPECTED", "internal", `Trace step uses unknown action ${JSON.stringify(taken)}.`);
        }
        const picks = Object.entries(itfState["mbt::nondetPicks"] ?? {}).sort(([a], [b]) => compareStrings(a, b));
        const args = Object.fromEntries(
          picks.flatMap(([name, pick]) => (isObject(pick) && pick.tag === "Some" ? [[name, formatItf(pick.value)]] : [])),
        );
        const key = canonical([previous, current, taken, canonical(args)]);
        let transition = transitions.get(key);
        if (transition === undefined) {
          transition = { id: `transition:${transitions.size}`, from: previous, to: current, action: actionIds[taken], args, observedCount: 0, origin: "tool-output" };
          transitions.set(key, transition);
        }
        transition.observedCount += 1;
        steps += 1;
      }
      previous = current;
    });
  }
  const result = [...states.values()];
  const seen = new Map<string, number>();
  for (const s of result) seen.set(s.label, (seen.get(s.label) ?? 0) + 1);
  for (const s of result) {
    if (seen.get(s.label)! > 1) {
      const suffix = ` #${s.id.slice("state:".length)}`;
      s.label += suffix;
      s.labelLines[s.labelLines.length - 1] += suffix;
    }
  }
  return [result, [...transitions.values()], steps];
}

/** Short rendering for labels: strings unquoted, variants by tag or by their display name in `variants`. */
function compactItf(v: Json, variants: Record<string, string> = {}): string {
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return `[${v.map((x) => compactItf(x, variants)).join(", ")}]`;
  if (isObject(v)) {
    if ("#map" in v) return `{${(v["#map"] as [Json, Json][]).map(([k, x]) => `${compactItf(k, variants)}: ${compactItf(x, variants)}`).join(", ")}}`;
    if ("#set" in v) return `{${(v["#set"] as Json[]).map((x) => compactItf(x, variants)).join(", ")}}`;
    if ("#tup" in v) return `(${(v["#tup"] as Json[]).map((x) => compactItf(x, variants)).join(", ")})`;
    if (isVariant(v)) {
      const tag = Object.hasOwn(variants, v.tag) ? variants[v.tag] : v.tag;
      return isUnit(v.value) ? tag : `${tag}(${compactItf(v.value, variants)})`;
    }
    if (!("#bigint" in v || "#unserializable" in v)) return `{${Object.entries(v).map(([k, x]) => `${k}: ${compactItf(x, variants)}`).join(", ")}}`;
  }
  return formatItf(v);
}

/** A state label on one line: entries within a group joined by ` · `, groups by ` | `. */
export function labelText(groups: string[][]): string {
  return groups.map((g) => g.join(" · ")).join(" | ");
}

/**
 * Label a state by grouping map-typed variables that share a declared key type.
 *
 * Within a group each key is one entry, with the first variable's value and
 * the other variables' values in parentheses (`c1: Loaned(m2)`); a missing
 * entry is shown as `-`, and the parentheses are omitted when every other
 * variable lacks the key. Each other variable is a group of its own, with
 * the entry `name=value`. Groups keep the declaration order of their first
 * variables.
 */
export function stateLabeler(varNames: string[], keyTypes: Record<string, string | null>, variants: Record<string, string> = {}): StateLabeler {
  const groups = new Map<string, string[]>();
  for (const name of varNames) {
    const group = keyTypes[name] || `var:${name}`;
    groups.set(group, [...(groups.get(group) ?? []), name]);
  }

  return (values) => {
    const parts: string[][] = [];
    for (const names of groups.values()) {
      if (!keyTypes[names[0]]) {
        parts.push(names.map((n) => `${n}=${compactItf(values[n], variants)}`));
        continue;
      }
      const maps = names.map((n) => {
        const entries = (isObject(values[n]) ? (values[n]["#map"] as [Json, Json][] | undefined) : undefined) ?? [];
        return new Map(entries.map(([k, x]) => [canonical(k), [k, x] as const]));
      });
      const keys = [...new Set(maps.flatMap((m) => [...m.keys()]))].sort(compareStrings);
      const entries = keys.map((k) => {
        const keyValue = maps.find((m) => m.has(k))!.get(k)![0];
        const vals = maps.map((m) => (m.has(k) ? compactItf(m.get(k)![1], variants) : "-"));
        const rest = vals.slice(1).some((v) => v !== "-") ? vals.slice(1) : [];
        return `${compactItf(keyValue, variants)}: ${vals[0]}${rest.length ? `(${rest.join(", ")})` : ""}`;
      });
      parts.push(entries.length ? entries : [`${names.join(", ")}: empty`]);
    }
    return parts;
  };
}

type Simulation = ModelConfig["quint"]["simulation"];

function quintRun(quint: string, path: string, relPath: string, sim: Simulation, init: string, step: string, extra: string[]): "no-violation-found" | "violation-found" {
  const argv = [
    quint, "run", "--backend", "typescript", "--seed", String(sim.seed),
    "--max-samples", String(sim.maxSamples), "--max-steps", String(sim.maxSteps),
    "--init", init, "--step", step, "--verbosity", "1", ...extra, path,
  ];
  const proc = runTool(argv, "quint");
  if (proc.stdout.includes("[ok]") && proc.status === 0) return "no-violation-found";
  if (proc.stdout.includes("[violation]")) return "violation-found";
  throw toolFailed("quint", proc, relPath);
}

function buildQuintView(modelDir: string, config: ModelConfig, workdir: string): QuintViewData {
  const qcfg = config.quint;
  const path = join(modelDir, qcfg.source);
  const relPath = rel(path);
  const text = readText(path);
  const lines = text.split("\n");
  const doc = (line: number, members: string[] = []) => docAbove(lines, line, ["///", "//"], relPath, members);
  const quint = findQuint();

  const irPath = join(workdir, "quint-ir.json");
  const smPath = join(workdir, "quint-sourcemap.json");
  let proc = runTool([quint, "parse", "--out", irPath, "--source-map", smPath, path], "quint");
  if (proc.status !== 0 || !existsSync(irPath)) throw toolFailed("quint", proc, relPath);
  proc = runTool([quint, "typecheck", path], "quint");
  if (proc.status !== 0) throw toolFailed("quint", proc, relPath);
  const ir = JSON.parse(readText(irPath)) as { modules: { name: string; declarations: IrNode[] }[] };
  const sm = new SourceMap(JSON.parse(readText(smPath)), text);
  if (ir.modules.length !== 1) throw unsupported(relPath, 1, "more than one Quint module per file");
  const module = ir.modules[0];
  const decls = new Map(module.declarations.filter((d) => "name" in d).map((d) => [d.name as string, d]));

  const require = (name: string, what: string): IrNode => {
    const decl = decls.get(name);
    if (decl === undefined) {
      throw new GenerationError("CONFIG_INVALID", "input", `${what} '${name}' is not declared in ${relPath}.`, "Fix the name in model.json or the model.", rel(join(modelDir, "model.json")));
    }
    return decl;
  };

  require(qcfg.init, "init action");
  require(qcfg.step, "step action");
  const varDecls = module.declarations
    .filter((d) => d.kind === "var")
    .sort((a, b) => sm.span(a).startLine - sm.span(b).startLine);
  const variables: QuintVariable[] = varDecls.map((d) => {
    const span = sm.span(d);
    const varDoc = doc(span.startLine);
    return {
      id: `var:${d.name}`,
      name: d.name as string,
      displayName: varDoc.displayName,
      type: sm.slice(d.typeAnnotation),
      description: varDoc.description,
      span,
      origin: "tool-output",
    };
  });
  const actions = module.declarations
    .filter((d) => d.kind === "def" && d.qualifier === "action")
    .map((d) => quintAction(d, sm, d.name === qcfg.init ? "init" : d.name === qcfg.step ? "step" : "action", doc))
    .sort((a, b) => a.span.startLine - b.span.startLine);
  // Sum-type variants cannot carry their own comment; the type's comment names them with `@label <variant> = ...`.
  const variantNames: Record<string, string> = {};
  for (const d of module.declarations) {
    if (d.kind === "typedef" && isObject(d.type) && d.type.kind === "sum") {
      const variants = ((d.type.fields as IrNode).fields as IrNode[]).map((f) => f.fieldName as string);
      Object.assign(variantNames, doc(sm.span(d).startLine, variants).members);
    }
  }

  const sim = qcfg.simulation;
  const invariants: QuintInvariant[] = qcfg.invariants.map((name) => {
    const d = require(name, "invariant");
    const outcome = quintRun(quint, path, relPath, sim, qcfg.init, qcfg.step, ["--invariant", name]);
    const span = sm.span(d);
    const invDoc = doc(span.startLine);
    return {
      id: `inv:${name}`,
      name,
      displayName: invDoc.displayName,
      description: invDoc.description,
      span,
      origin: "tool-output",
      check: { evidence: "sampled-check", outcome, seed: String(sim.seed), maxSamples: sim.maxSamples, maxSteps: sim.maxSteps },
    };
  });

  const traceDir = join(workdir, "traces");
  mkdirSync(traceDir);
  const shown: Simulation = { ...sim, maxSamples: sim.traces ?? sim.maxSamples };
  quintRun(quint, path, relPath, shown, qcfg.init, qcfg.step, [
    "--no-invariant", "--mbt", "--n-traces", String(shown.maxSamples), "--out-itf", join(traceDir, "t_{seq}.itf.json"),
  ]);
  const traceFiles = readdirSync(traceDir)
    .filter((f) => /^t_.*\.itf\.json$/.test(f))
    .map((f) => [Number(/\d+/.exec(f)![0]), f] as const)
    .sort(([a], [b]) => a - b);
  const traces = traceFiles.map(([, f]) => (JSON.parse(readText(join(traceDir, f))) as { states: ItfState[] }).states);
  const actionIds = Object.fromEntries(actions.map((a) => [a.name, a.id]));
  const varNames = variables.map((v) => v.name);
  const keyTypes = Object.fromEntries(
    varDecls.map((d) => {
      const annotation = d.typeAnnotation as IrNode;
      return [d.name as string, annotation.kind === "fun" ? sm.slice(annotation.arg) : null];
    }),
  );
  const [states, transitions, steps] = buildStateGraph(traces, varNames, actionIds, stateLabeler(varNames, keyTypes, variantNames));

  return {
    contractVersion: CONTRACT_VERSION,
    modelId: config.id,
    kind: "quint",
    title: config.title,
    source: sourceInfo(path, module.name),
    generation: {
      generator: GENERATOR,
      tools: [{
        name: "quint",
        version: toolVersion([quint, "--version"], "quint"),
        invocation: "quint parse --source-map; quint typecheck; quint run --backend typescript",
      }],
      checks: statements(
        ["quint.typecheck", "quint typecheck accepted the model."],
        ["quint.config-declared", "Every configured invariant and the init/step actions are declared."],
      ),
      notes: statements(
        ["quint.observed-only", "States and transitions are those observed in the simulation traces; other reachable states may exist."],
        ["quint.unobserved-not-disabled", "An action without an observed transition from a state was not observed there; that does not show it is disabled."],
        ["quint.sampled-not-proof", "Invariant results are sampled checks (random simulation), not proofs."],
        ["quint.state-labels", "State labels list map-typed variables grouped by declared key type: each key once, the first variable's value, then the others in parentheses when present."],
        ["descriptions-from-comments", "Descriptions and display names come from the comment lines directly above each declaration; `@label` lines give the display names."],
      ),
    },
    correspondences: [],
    variables,
    actions,
    invariants,
    simulation: {
      evidence: "observed-execution",
      invocation:
        `quint run --backend typescript --mbt --no-invariant --seed ${shown.seed} ` +
        `--max-samples ${shown.maxSamples} --n-traces ${shown.maxSamples} --max-steps ${shown.maxSteps}`,
      seed: String(shown.seed),
      maxSamples: shown.maxSamples,
      maxSteps: shown.maxSteps,
      traceCount: traces.length,
      stepCount: steps,
    },
    states,
    transitions,
  };
}

// ----------------------------------------------------------------- assembly

function attachCorrespondences(modelDir: string, config: ModelConfig, alloy: AlloyViewData, quint: QuintViewData): void {
  if (!config.correspondences) return;
  const path = join(modelDir, config.correspondences);
  const entries = JSON.parse(readText(path)) as { alloy?: string; quint?: string; label?: string }[];
  const alloyIds = new Set([...alloy.signatures, ...alloy.relations, ...alloy.paragraphs].map((e) => e.id));
  const quintIds = new Set([...quint.variables, ...quint.actions, ...quint.invariants].map((e) => e.id));
  entries.forEach((e, i) => {
    if (!e.alloy || !alloyIds.has(e.alloy) || !e.quint || !quintIds.has(e.quint) || !e.label) {
      throw new GenerationError(
        "CORRESPONDENCE_INVALID", "input", `Entry ${i} refers to an unknown element or lacks a label.`,
        "Use element ids from the generated JSON (e.g. sig:Copy, var:status).", rel(path),
      );
    }
    const common = { label: e.label, origin: "manual-annotation", semanticStatus: "unverified" } as const;
    alloy.correspondences.push({ localId: e.alloy, targetView: "quint", targetId: e.quint, ...common });
    quint.correspondences.push({ localId: e.quint, targetView: "alloy", targetId: e.alloy, ...common });
  });
}

function loadConfig(path: string): ModelConfig {
  const invalid = (detail: string) =>
    new GenerationError(
      "CONFIG_INVALID", "input", `Model config is invalid: ${detail}`,
      "Provide id, title, description, alloy and quint as in models/library-lending/model.json.", rel(path),
    );
  let config: Json;
  try {
    config = JSON.parse(readText(path));
  } catch (e) {
    throw invalid((e as Error).message);
  }
  if (!isObject(config)) throw invalid("not a JSON object");
  for (const key of ["id", "title", "description", "alloy", "quint"]) {
    if (!(key in config)) throw invalid(`missing "${key}"`);
  }
  if (typeof config.id !== "string" || !new RegExp(PROJECT_ID).test(config.id)) throw invalid(`"id" must match ${PROJECT_ID}`);
  const simulation = isObject(config.quint) ? config.quint.simulation : undefined;
  const traces = isObject(simulation) ? simulation.traces : undefined;
  if (traces !== undefined && !(Number.isInteger(traces) && (traces as number) > 0)) throw invalid(`"traces" must be a positive integer`);
  return config as unknown as ModelConfig;
}

function withTempDir<T>(build: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "model-explorer-"));
  try {
    return build(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The project directories PROJECTS_FILE lists. */
function projectDirs(): string[] {
  const invalid = (detail: string) =>
    new GenerationError(
      "CONFIG_INVALID", "input", `Project list is invalid: ${detail}`,
      `List the project directories as {"projects": ["models/library-lending"]}.`, PROJECTS_FILE,
    );
  const path = join(ROOT, PROJECTS_FILE);
  if (!existsSync(path)) throw invalid("the file does not exist");
  let list: Json;
  try {
    list = JSON.parse(readText(path));
  } catch (e) {
    throw invalid((e as Error).message);
  }
  const projects = isObject(list) ? list.projects : undefined;
  if (!Array.isArray(projects) || !projects.every((p) => typeof p === "string")) throw invalid(`"projects" must be an array of directories`);
  return projects.map((p) => resolve(ROOT, p));
}

/** Every project directory with its config. Outputs are named by config id, so ids must differ. */
function loadProjects(): [string, ModelConfig][] {
  const byId = new Map<string, [string, ModelConfig]>();
  for (const dir of projectDirs()) {
    const configPath = join(dir, "model.json");
    if (!existsSync(configPath)) {
      throw new GenerationError(
        "CONFIG_INVALID", "input", `Project directory '${rel(dir)}' has no model.json.`,
        "Correct the directory or add its model.json.", PROJECTS_FILE,
      );
    }
    const config = loadConfig(configPath);
    const other = byId.get(config.id);
    if (other) {
      throw new GenerationError(
        "CONFIG_INVALID", "input", `Project id '${config.id}' is already used by ${rel(other[0])}.`,
        `List each directory once in ${PROJECTS_FILE}, and give each model.json its own id.`, rel(configPath),
      );
    }
    byId.set(config.id, [dir, config]);
  }
  return [...byId.values()];
}

/** Return {relative output path: JSON text} for every project. */
function generate(): Record<string, string> {
  const outputs: Record<string, string> = {};
  const manifest: ModelManifest = { contractVersion: CONTRACT_VERSION, models: [] };
  for (const [modelDir, config] of loadProjects()) {
    const alloy = withTempDir((tmp) => buildAlloyView(modelDir, config, tmp));
    const quint = withTempDir((tmp) => buildQuintView(modelDir, config, tmp));
    attachCorrespondences(modelDir, config, alloy, quint);
    const id = config.id;
    outputs[`public/data/${id}.alloy.json`] = dump(alloy);
    outputs[`public/data/${id}.quint.json`] = dump(quint);
    manifest.models.push({ id, title: config.title, description: config.description, views: { alloy: `${id}.alloy.json`, quint: `${id}.quint.json` } });
  }
  outputs["public/data/manifest.json"] = dump(manifest);
  return outputs;
}

function dump(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

type FileChange = { path: string; change: "created" | "modified" };

function planChanges(outputs: Record<string, string>): FileChange[] {
  const changes: FileChange[] = [];
  for (const [relPath, content] of Object.entries(outputs)) {
    const target = join(ROOT, relPath);
    if (!existsSync(target)) changes.push({ path: relPath, change: "created" });
    else if (readText(target) !== content) changes.push({ path: relPath, change: "modified" });
  }
  return changes;
}

function writeAtomically(relPath: string, content: string): void {
  const target = join(ROOT, relPath);
  mkdirSync(dirname(target), { recursive: true });
  const tmp = join(dirname(target), `.${basename(target)}.${randomBytes(6).toString("hex")}`);
  try {
    writeFileSync(tmp, content, { encoding: "utf8", flag: "wx" });
    renameSync(tmp, target);
  } catch (e) {
    try {
      unlinkSync(tmp);
    } catch {
      // never created, or already renamed
    }
    throw e;
  }
}

// ---------------------------------------------------------------------- CLI

const PROG = "generate-data.ts";
const FORMATS = ["text", "json"] as const;
type Format = (typeof FORMATS)[number];
interface Args {
  format: Format;
  dryRun: boolean;
}

const USAGE = `usage: ${PROG} [-h] [--format {${FORMATS.join(",")}}] [--dry-run]`;
const HELP = `${USAGE}

Regenerate public/data/*.json using the Alloy and Quint CLIs, from the project
directories listed in ${PROJECTS_FILE}: {"projects": ["<directory>", ...]}. Directories are
relative to the repository root and each holds a model.json. The explorer offers
the projects in the listed order.

options:
  -h, --help            show this help message and exit
  --format {${FORMATS.join(",")}}  output format (default: text)
  --dry-run             report the files that would change without writing

requires:
  alloy on PATH (or ALLOY_BIN), its jar beside it (or ALLOY_JAR), java on PATH,
  and \`npm ci\` for Quint

exit codes:
${EXIT_MEANINGS.map(([code, meaning]) => `  ${String(code).padEnd(3)} ${meaning}`).join("\n")}
`;

class UsageError extends Error {}

/** The parsed options, or "help" when help was asked for. */
function parseCommandLine(argv: string[]): Args | "help" {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: { help: { type: "boolean", short: "h" }, format: { type: "string" }, "dry-run": { type: "boolean" } },
      strict: true,
      allowPositionals: false,
    }));
  } catch (e) {
    throw new UsageError((e as Error).message);
  }
  if (values.help) return "help";
  const format = values.format ?? "text";
  if (!(FORMATS as readonly string[]).includes(format)) {
    throw new UsageError(`argument --format: invalid choice: '${format}' (choose from ${FORMATS.join(", ")})`);
  }
  return { format: format as Format, dryRun: values["dry-run"] ?? false };
}

export function main(argv: string[]): number {
  let args: Args | "help";
  try {
    args = parseCommandLine(argv);
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    process.stderr.write(`${USAGE}\n${PROG}: error: ${e.message}\n`);
    return EXIT.usage;
  }
  if (args === "help") {
    process.stdout.write(HELP);
    return 0;
  }
  const written: FileChange[] = [];
  try {
    const outputs = generate();
    const changes = planChanges(outputs);
    if (!args.dryRun) {
      for (const change of changes) {
        try {
          writeAtomically(change.path, outputs[change.path]);
        } catch (e) {
          throw new GenerationError(
            "OUTPUT_WRITE_FAILED", "filesystem", `Could not write ${change.path}: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`,
            "Check that public/data is writable and run again.", change.path,
          );
        }
        written.push(change);
      }
    }
    const result = { outputs: Object.keys(outputs).sort(compareStrings), upToDate: changes.length === 0 };
    return emitSuccess(args, result, args.dryRun ? changes : written);
  } catch (e) {
    const err = e instanceof GenerationError ? e : new GenerationError("INTERNAL_ERROR", "internal", e instanceof Error ? `${e.name}: ${e.message}` : String(e));
    return emitError(args, err, written);
  }
}

function emitSuccess(args: Args, result: { outputs: string[]; upToDate: boolean }, fileChanges: FileChange[]): number {
  if (args.format === "json") {
    process.stdout.write(`${JSON.stringify({ ...envelope("success", 0, args, fileChanges), result }, null, 2)}\n`);
  } else {
    const verb = args.dryRun ? "would change" : "changed";
    const out = fileChanges.length ? fileChanges.map((c) => `${verb}: ${c.path} (${c.change})`) : [`up to date: ${result.outputs.length} files`];
    process.stdout.write(`${out.join("\n")}\n`);
  }
  return 0;
}

function emitError(args: Args, err: GenerationError, fileChanges: FileChange[]): number {
  const code = EXIT[err.category];
  const error = {
    code: err.code,
    category: err.category,
    message: err.message,
    recoverable: err.recovery !== null,
    ...(err.recovery ? { recovery: err.recovery } : {}),
    ...(err.path ? { location: { path: err.path, ...(err.line ? { line: err.line } : {}) } } : {}),
  };
  if (args.format === "json") {
    process.stderr.write(`${JSON.stringify({ ...envelope("error", code, args, fileChanges), error }, null, 2)}\n`);
  } else {
    const where = err.path ? ` (${err.path}${err.line ? `:${err.line}` : ""})` : "";
    const out = [`error[${err.code}]${where}: ${err.message}`];
    if (err.recovery) out.push(`  recovery: ${err.recovery}`);
    for (const c of fileChanges) out.push(`  already ${c.change}: ${c.path}`);
    process.stderr.write(`${out.join("\n")}\n`);
  }
  return code;
}

function envelope(status: "success" | "error", code: number, args: Args, fileChanges: FileChange[]) {
  return { schemaVersion: ENVELOPE_VERSION, status, command: "generate-data", exitCode: code, dryRun: args.dryRun, fileChanges, warnings: [], logs: [] };
}

if (import.meta.main) {
  process.exitCode = main(process.argv.slice(2));
}
