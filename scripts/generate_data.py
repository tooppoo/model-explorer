#!/usr/bin/env python3
"""Generate Model Explorer display JSON from the models under models/.

For every models/<id>/model.json this runs the model tools, extracts the
structure, and writes public/data/<id>.alloy.json, public/data/<id>.quint.json
and public/data/manifest.json.

Sources of each piece of data:
  Alloy  - Alloy's parser, through scripts/alloy/AlloyStructure.java (tool-output):
           signatures, fields, multiplicities, extends, spans, paragraphs and
           the references they resolve to. `alloy exec` receipt (tool-output):
           command outcomes and instances. Comments above declarations:
           descriptions and `@label` display names.
  Quint  - `quint parse` IR + source map (tool-output): variables, actions,
           guards/updates, spans. `quint run --mbt` ITF traces (tool-output):
           observed states and transitions. `quint run --invariant` per
           invariant: sampled-check outcome.
  Manual - models/<id>/<correspondences file>: hand-declared correspondences.

Exit codes are listed by --help. Python standard library only; Alloy's parser
runs on the JDK named in mise.toml.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Iterable

ROOT = Path(__file__).resolve().parent.parent
CONTRACT_VERSION = "0.1.0"
GENERATOR = "scripts/generate_data.py"
ENVELOPE_VERSION = "1"

EXIT = {"usage": 2, "input": 3, "environment": 4, "filesystem": 5, "internal": 70}
EXIT_MEANINGS = [
    (0, "success"),
    (EXIT["usage"], "usage error"),
    (EXIT["input"], "invalid model or config"),
    (EXIT["environment"], "missing or failing tool"),
    (EXIT["filesystem"], "file-system failure"),
    (EXIT["internal"], "internal error"),
]


@dataclass
class GenerationError(Exception):
    code: str
    category: str
    message: str
    recovery: str | None = None
    path: str | None = None
    line: int | None = None

    def __str__(self) -> str:  # pragma: no cover - used in tracebacks only
        return f"{self.code}: {self.message}"


def unsupported(path: str, line: int, what: str) -> GenerationError:
    return GenerationError(
        "MODEL_UNSUPPORTED_CONSTRUCT",
        "input",
        f"The explorer does not show {what}.",
        "Rewrite the construct within the supported subset (see README) or extend scripts/generate_data.py.",
        path,
        line,
    )


# ---------------------------------------------------------------- utilities


def line_of(text: str, index: int) -> int:
    return text.count("\n", 0, index) + 1


LABEL_LINE = re.compile(r"@label\s+(?:(?P<member>[A-Za-z_]\w*)\s*=\s*)?(?P<text>\S.*?)\s*")


@dataclass(frozen=True)
class Doc:
    """The comment directly above a declaration: its description and `@label` display names."""

    description: str | None
    display_name: str | None
    members: dict[str, str]


def doc_above(
    lines: list[str], start_line: int, markers: tuple[str, ...], path: str, members: Iterable[str] = ()
) -> Doc:
    """Read the contiguous comment lines directly above a 1-based line.

    `@label <text>` names the declaration; `@label <member> = <text>` names one of
    `members` (a variant or parameter). Other lines form the description.
    """
    found: list[tuple[int, str]] = []
    i = start_line - 2
    while i >= 0:
        stripped = lines[i].strip()
        marker = next((m for m in markers if stripped.startswith(m)), None)
        if marker is None:
            break
        found.append((i + 1, stripped[len(marker):].strip()))
        i -= 1
    allowed = set(members)
    description: list[str] = []
    own: str | None = None
    named: dict[str, str] = {}

    def invalid(line: int, message: str, recovery: str) -> GenerationError:
        return GenerationError("MODEL_INVALID_LABEL", "input", message, recovery, path, line)

    for line, body in reversed(found):
        if not body.startswith("@label"):
            description.append(body)
            continue
        m = LABEL_LINE.fullmatch(body)
        if m is None:
            raise invalid(line, "An `@label` line needs a name after it.", "Write `@label <name>` or `@label <member> = <name>`.")
        member, label = m.group("member"), m.group("text")
        if member is None:
            if own is not None:
                raise invalid(line, "The declaration has more than one `@label`.", "Keep one `@label <name>` line.")
            own = label
        elif member not in allowed:
            known = ", ".join(sorted(allowed)) or "none"
            raise invalid(line, f"`{member}` is not a variant or parameter of this declaration (known: {known}).", "Fix the name before `=`.")
        elif member in named:
            raise invalid(line, f"`{member}` has more than one `@label`.", "Keep one `@label` line per name.")
        else:
            named[member] = label
    return Doc(" ".join(description) or None, own, named)


def run_tool(argv: list[str], tool: str, cwd: Path | None = None) -> subprocess.CompletedProcess[str]:
    try:
        return subprocess.run(argv, cwd=cwd, capture_output=True, text=True, check=False)
    except FileNotFoundError as exc:
        raise GenerationError(
            "TOOL_NOT_FOUND", "environment", f"{tool} could not be started ({argv[0]}).", install_hint(tool)
        ) from exc


def install_hint(tool: str) -> str:
    if tool == "alloy":
        return "Run `mise install`, or put `alloy` on PATH or set ALLOY_BIN."
    if tool == "alloy-jar":
        return "Run `mise install`, or set ALLOY_JAR to Alloy's org.alloytools.alloy.dist.jar."
    if tool == "java":
        return "Run `mise install`, or put a JDK's `java` on PATH."
    return "Run `npm ci` so that node_modules/.bin/quint exists."


def tool_failed(tool: str, proc: subprocess.CompletedProcess[str], path: str) -> GenerationError:
    detail = (proc.stderr or proc.stdout).strip().splitlines()[-5:]
    return GenerationError(
        "TOOL_FAILED",
        "input",
        f"{tool} exited with {proc.returncode}: {' | '.join(detail)}",
        f"Fix the model so that {tool} accepts it, then run again.",
        path,
    )


def find_alloy() -> list[str]:
    explicit = os.environ.get("ALLOY_BIN")
    found = explicit or shutil.which("alloy")
    if not found:
        raise GenerationError(
            "TOOL_NOT_FOUND", "environment", "Alloy CLI not found.", install_hint("alloy")
        )
    return [found]


def find_alloy_jar() -> Path:
    """Alloy's jar: ALLOY_JAR, or the one installed beside the `alloy` launcher (<prefix>/lib/app/)."""
    explicit = os.environ.get("ALLOY_JAR")
    jar = Path(explicit) if explicit else Path(find_alloy()[0]).resolve().parent.parent / "lib" / "app" / ALLOY_JAR_NAME
    if not jar.is_file():
        raise GenerationError("TOOL_NOT_FOUND", "environment", f"Alloy's jar was not found at {jar}.", install_hint("alloy-jar"))
    return jar


def find_java() -> str:
    found = shutil.which("java")
    if not found:
        raise GenerationError("TOOL_NOT_FOUND", "environment", "Java (a JDK) not found.", install_hint("java"))
    return found


def find_quint() -> list[str]:
    local = ROOT / "node_modules" / ".bin" / "quint"
    if not local.exists():
        raise GenerationError("TOOL_NOT_FOUND", "environment", "Quint CLI not found.", install_hint("quint"))
    return [str(local)]


def tool_version(argv: list[str], tool: str) -> str:
    proc = run_tool(argv, tool)
    if proc.returncode != 0:
        raise tool_failed(tool, proc, "")
    return proc.stdout.strip().splitlines()[-1].strip()


def statements(*items: tuple[str, str]) -> list[dict[str, str]]:
    """Generation checks/notes: a stable id (for translation by clients) and English text."""
    return [{"id": i, "text": t} for i, t in items]


def source_info(path: Path, module_name: str) -> dict[str, Any]:
    content = path.read_text(encoding="utf-8")
    return {
        "path": path.relative_to(ROOT).as_posix(),
        "moduleName": module_name,
        "sha256": hashlib.sha256(content.encode("utf-8")).hexdigest(),
        "content": content,
    }


# -------------------------------------------------------------------- Alloy

ALLOY_JAR_NAME = "org.alloytools.alloy.dist.jar"
ALLOY_STRUCTURE = ROOT / "scripts" / "alloy" / "AlloyStructure.java"


def parse_alloy(model_path: Path, rel_path: str) -> dict[str, Any]:
    """The file's structure as Alloy's parser resolves it (see AlloyStructure.java)."""
    proc = run_tool([find_java(), "-cp", str(find_alloy_jar()), str(ALLOY_STRUCTURE), str(model_path)], "java")
    if proc.returncode != 0:
        detail = proc.stderr.strip().splitlines()
        message = next((l for l in reversed(detail) if not l.startswith("Picked up JAVA_TOOL_OPTIONS")), "")
        m = re.match(r"line (\d+): (.*)", message)
        raise GenerationError(
            "TOOL_FAILED",
            "input",
            f"Alloy's parser rejected the model: {m.group(2) if m else message}",
            "Fix the model so that Alloy accepts it, then run again.",
            rel_path,
            int(m.group(1)) if m else None,
        )
    return json.loads(proc.stdout)


def extract_alloy(rel_path: str, text: str, parsed: dict[str, Any]) -> dict[str, Any]:
    """Map Alloy's parse to view elements, stopping at constructs the explorer cannot show."""
    lines = text.splitlines()
    doc = lambda line: doc_above(lines, line, ("//", "--"), rel_path)  # noqa: E731

    def reject(line: int, what: str) -> GenerationError:
        return unsupported(rel_path, line, what)

    for o in parsed["opens"]:
        raise reject(o["line"], f"`open` declarations ({o['name']})")
    for x in parsed["lets"]:
        raise reject(x["line"], "`let` declarations")

    sig_names = {s["name"] for s in parsed["sigs"]}
    sigs = []
    for s in parsed["sigs"]:
        line = s["span"]["startLine"]
        if s["enum"]:
            raise reject(line, "`enum` declarations")
        if s["variable"]:
            raise reject(line, "mutable (`var`) signatures")
        if s["subset"]:
            raise reject(line, "subset (`in`) signatures")
        if s["signatureFacts"]:
            raise reject(line, "signature facts")
        if s["parent"] and s["parent"] not in sig_names:
            raise reject(line, f"extending a signature not declared in this file ({s['parent']})")
        d = doc(line)
        sigs.append({
            "id": f"sig:{s['name']}",
            "name": s["name"],
            "displayName": d.display_name,
            "abstract": s["abstract"],
            "multiplicity": s["multiplicity"],
            "parent": f"sig:{s['parent']}" if s["parent"] else None,
            "description": d.description,
            "span": s["span"],
            "origin": "tool-output",
        })

    relations = []
    for f in parsed["fields"]:
        line = f["span"]["startLine"]
        if f["variable"]:
            raise reject(line, "mutable (`var`) fields")
        if f["multiplicity"] is None or f["to"] not in sig_names:
            raise reject(line, f"field types other than a signature of this file (`{f['type']}`)")
        d = doc(line)
        relations.append({
            "id": f"field:{f['owner']}.{f['name']}",
            "name": f["name"],
            "displayName": d.display_name,
            "from": f"sig:{f['owner']}",
            "to": f"sig:{f['to']}",
            "multiplicity": f["multiplicity"],
            "description": d.description,
            "span": f["span"],
            "origin": "tool-output",
        })

    sig_order = [x["id"] for x in sigs]
    field_order = [x["id"] for x in relations]
    paragraphs = []
    for p in parsed["paragraphs"]:
        line = p["span"]["startLine"]
        if p["kind"] == "fun":
            raise reject(line, "`fun` declarations")
        name = p["name"] or f"{p['kind']}@L{line}"
        found = {f"sig:{r['sig']}" if "sig" in r else f"field:{r['owner']}.{r['field']}" for r in p["references"]}
        d = doc(line)
        paragraphs.append({
            "id": f"{p['kind']}:{name}",
            "kind": p["kind"],
            "name": name,
            "displayName": d.display_name,
            "description": d.description,
            "span": p["span"],
            # Listed as signatures, then fields, each in declaration order.
            "references": [i for i in sig_order + field_order if i in found],
            "origin": "tool-output",
        })

    paragraph_ids = {(p["kind"], p["name"]): p["id"] for p in paragraphs}
    commands = []
    for c in parsed["commands"]:
        wanted = "pred" if c["kind"] == "run" else "assert"
        if c["target"] and (wanted, c["target"]) not in paragraph_ids:
            raise reject(c["span"]["startLine"], f"commands whose target is not a {wanted} in this file")
        commands.append({
            "kind": c["kind"],
            "name": c["name"],
            "target": paragraph_ids.get((wanted, c["target"])) if c["target"] else None,
            "expect": None if c["expect"] is None else min(c["expect"], 1),
            "displayName": doc(c["span"]["startLine"]).display_name,
            "span": c["span"],
        })

    return {
        "moduleName": parsed["moduleName"] or Path(rel_path).stem,
        "signatures": sigs,
        "relations": relations,
        "paragraphs": paragraphs,
        "commands": commands,
    }


def run_alloy(model_path: Path, rel_path: str, workdir: Path) -> dict[str, Any]:
    out_dir = workdir / "alloy-out"
    proc = run_tool([*find_alloy(), "exec", "-f", "-q", "-c", "*", "-t", "json", "-o", str(out_dir), str(model_path)], "alloy")
    receipt = out_dir / "receipt.json"
    # Exit 1 with a receipt means a command missed its `expect`; the outcome is still reported.
    unmet = proc.returncode == 1 and "against expectation" in proc.stdout + proc.stderr
    if (proc.returncode != 0 and not unmet) or not receipt.exists():
        raise tool_failed("alloy", proc, rel_path)
    return json.loads(receipt.read_text(encoding="utf-8"))


def alloy_outcomes(extracted: dict[str, Any], receipt: dict[str, Any], rel_path: str) -> tuple[list[dict], list[str]]:
    """Attach the receipt's outcome and first instance to each command; return them with the checks done."""
    tool_cmds = receipt["commands"]
    commands = []
    for i, c in enumerate(extracted["commands"]):
        t = tool_cmds.get(c["name"])
        if t is None or t["type"] != c["kind"]:
            raise GenerationError(
                "TOOL_OUTPUT_UNEXPECTED",
                "internal",
                f"The Alloy receipt has no {c['kind']} command named {c['name']}.",
                None,
                rel_path,
                c["span"]["startLine"],
            )
        solutions = t.get("solution") or []
        found = bool(solutions)
        if c["kind"] == "run":
            outcome = "instance-found" if found else "no-instance-found"
        else:
            outcome = "counterexample-found" if found else "no-counterexample-found"
        scope = ([f"default {t['overall']}"] if t.get("overall", -1) >= 0 else []) + list(t.get("scopes", []))
        commands.append({
            "id": f"cmd:{i}",
            "kind": c["kind"],
            "name": c["name"],
            "displayName": c["displayName"],
            "target": c["target"],
            "source": t["source"],
            "span": c["span"],
            "scope": scope,
            "outcome": outcome,
            "expect": c["expect"],
            "instance": alloy_instance(solutions[0]) if found else None,
            "origin": "tool-output",
        })
    checks = statements(
        ("alloy.commands-executed", "Every command in the file was executed by Alloy."),
    )
    return commands, checks


def alloy_instance(solution: dict[str, Any]) -> dict[str, Any]:
    values = solution["instances"][0]["values"]
    return {atom: fields for atom, fields in values.items() if re.search(r"\$\d+$", atom)}


def build_alloy_view(model_dir: Path, config: dict[str, Any], workdir: Path) -> dict[str, Any]:
    path = model_dir / config["alloy"]["source"]
    rel = path.relative_to(ROOT).as_posix()
    text = path.read_text(encoding="utf-8")
    extracted = extract_alloy(rel, text, parse_alloy(path, rel))
    receipt = run_alloy(path, rel, workdir)
    commands, checks = alloy_outcomes(extracted, receipt, rel)
    alloy_cmd = find_alloy()
    return {
        "contractVersion": CONTRACT_VERSION,
        "modelId": config["id"],
        "kind": "alloy",
        "title": config["title"],
        "source": source_info(path, extracted["moduleName"]),
        "generation": {
            "generator": GENERATOR,
            "tools": [{
                "name": "alloy",
                "version": tool_version([*alloy_cmd, "version"], "alloy"),
                "invocation": "alloy exec -c '*' -t json",
            }],
            "checks": checks,
            "notes": statements(
                ("alloy.structure-from-parser", "Signatures, fields, paragraphs and their spans come from Alloy's parser."),
                ("descriptions-from-comments", "Descriptions and display names come from the comment lines directly above each declaration; `@label` lines give the display names."),
                ("alloy.references-resolved", "Paragraph references are the signatures and fields a paragraph names, as Alloy resolves them; predicates it calls are not followed."),
                ("alloy.bounded-scope", "Command outcomes hold only within the stated scope."),
            ),
        },
        "correspondences": [],
        "signatures": extracted["signatures"],
        "relations": extracted["relations"],
        "paragraphs": extracted["paragraphs"],
        "commands": commands,
    }


# -------------------------------------------------------------------- Quint


class SourceMap:
    def __init__(self, raw: dict[str, Any], text: str):
        self.map = raw["map"]
        self.text = text

    def extent(self, node: Any) -> tuple[int, int] | None:
        """Min start / max end character index (end inclusive) over every id in the subtree."""
        lo, hi = None, None
        for nid in collect_ids(node):
            loc = self.map.get(str(nid))
            if loc is None:
                continue
            s, e = loc[1]["index"], loc[2]["index"]
            lo = s if lo is None else min(lo, s)
            hi = e if hi is None else max(hi, e)
        return None if lo is None else (lo, hi)

    def slice(self, node: Any) -> str:
        ext = self.extent(node)
        if ext is None:
            raise GenerationError("TOOL_OUTPUT_UNEXPECTED", "internal", "Quint source map lacks a node.")
        return re.sub(r"\s+", " ", self.text[ext[0]:ext[1] + 1]).strip()

    def span(self, node: Any) -> dict[str, int]:
        ext = self.extent(node)
        if ext is None:
            raise GenerationError("TOOL_OUTPUT_UNEXPECTED", "internal", "Quint source map lacks a node.")
        return {"startLine": line_of(self.text, ext[0]), "endLine": line_of(self.text, ext[1])}


def collect_ids(node: Any):
    if isinstance(node, dict):
        if isinstance(node.get("id"), int):
            yield node["id"]
        for v in node.values():
            yield from collect_ids(v)
    elif isinstance(node, list):
        for v in node:
            yield from collect_ids(v)


def quint_action(decl: dict[str, Any], sm: SourceMap, role: str, doc: Callable[..., Doc]) -> dict[str, Any]:
    expr = decl["expr"]
    params, body = [], expr
    if expr.get("kind") == "lambda":
        body = expr["expr"]
        sig_args = (decl.get("typeAnnotation") or {}).get("args") or []
        for i, p in enumerate(expr["params"]):
            annotation = p.get("typeAnnotation") or (sig_args[i] if i < len(sig_args) else None)
            params.append({"name": p["name"], "displayName": None, "type": sm.slice(annotation) if annotation else "?"})
    guards, updates = [], []
    if body.get("kind") == "app" and body.get("opcode") == "actionAll":
        for arg in body["args"]:
            target = updates if arg.get("kind") == "app" and arg.get("opcode") == "assign" else guards
            target.append(sm.slice(arg))
    span = sm.span(decl)
    action_doc = doc(span["startLine"], [p["name"] for p in params])
    for p in params:
        p["displayName"] = action_doc.members.get(p["name"])
    return {
        "id": f"action:{decl['name']}",
        "name": decl["name"],
        "displayName": action_doc.display_name,
        "role": role,
        "params": params,
        "guards": guards,
        "updates": updates,
        "description": action_doc.description,
        "span": span,
        "origin": "tool-output",
    }


def format_itf(v: Any) -> str:
    """Render an ITF value in Quint-like syntax."""
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, (int, float)):
        return str(v)
    if isinstance(v, str):
        return json.dumps(v, ensure_ascii=False)
    if isinstance(v, list):
        return "[" + ", ".join(format_itf(x) for x in v) + "]"
    if isinstance(v, dict):
        if "#bigint" in v:
            return v["#bigint"]
        if "#map" in v:
            items = sorted(v["#map"], key=lambda kv: canonical(kv[0]))
            return "Map(" + ", ".join(f"{format_itf(k)} -> {format_itf(x)}" for k, x in items) + ")"
        if "#set" in v:
            return "Set(" + ", ".join(format_itf(x) for x in sorted(v["#set"], key=canonical)) + ")"
        if "#tup" in v:
            return "(" + ", ".join(format_itf(x) for x in v["#tup"]) + ")"
        if "#unserializable" in v:
            return str(v["#unserializable"])
        if set(v) == {"tag", "value"}:
            inner = v["value"]
            if isinstance(inner, dict) and inner.get("#tup") == []:
                return v["tag"]
            return f"{v['tag']}({format_itf(inner)})"
        return "{ " + ", ".join(f"{k}: {format_itf(x)}" for k, x in v.items()) + " }"
    raise GenerationError("TOOL_OUTPUT_UNEXPECTED", "internal", f"Unknown ITF value {v!r}.")


def normalize_itf(v: Any) -> Any:
    if isinstance(v, list):
        return [normalize_itf(x) for x in v]
    if isinstance(v, dict):
        if "#map" in v:
            return {"#map": sorted(([normalize_itf(k), normalize_itf(x)] for k, x in v["#map"]), key=canonical)}
        if "#set" in v:
            return {"#set": sorted((normalize_itf(x) for x in v["#set"]), key=canonical)}
        return {k: normalize_itf(x) for k, x in v.items()}
    return v


def canonical(v: Any) -> str:
    return json.dumps(v, sort_keys=True, ensure_ascii=False)


def build_state_graph(
    traces: list[list[dict[str, Any]]],
    var_names: list[str],
    action_ids: dict[str, str],
    label: Callable[[dict[str, Any]], list[list[str]]] | None = None,
):
    """Aggregate MBT ITF traces into distinct observed states and transitions.

    Every ITF state carries `mbt::actionTaken` and `mbt::nondetPicks`. The first
    state of each trace is initial; each later state is reached by one step.
    `label` names a state from its normalized variable values, as groups of
    entries (see `state_labeler`). A state gets the one-line `label` and the
    same entries as `labelLines`; both are made unique by appending the state
    number when two states would share a label.
    """
    states: dict[str, dict[str, Any]] = {}
    transitions: dict[tuple, dict[str, Any]] = {}
    steps = 0

    def state_id(itf_state: dict[str, Any], initial: bool) -> str:
        values = {name: normalize_itf(itf_state[name]) for name in var_names}
        key = canonical(values)
        if key not in states:
            groups = label(values) if label else None
            states[key] = {
                "id": f"state:{len(states)}",
                **({"label": label_text(groups), "labelLines": [e for g in groups for e in g]} if groups else {}),
                "initial": False,
                "values": {name: format_itf(values[name]) for name in var_names},
                "observedCount": 0,
                "origin": "tool-output",
            }
        entry = states[key]
        entry["observedCount"] += 1
        entry["initial"] = entry["initial"] or initial
        return entry["id"]

    for trace in traces:
        previous = None
        for index, itf_state in enumerate(trace):
            current = state_id(itf_state, index == 0)
            if index > 0:
                taken = itf_state["mbt::actionTaken"]
                if taken not in action_ids:
                    raise GenerationError(
                        "TOOL_OUTPUT_UNEXPECTED", "internal", f"Trace step uses unknown action {taken!r}."
                    )
                args = {
                    name: format_itf(pick["value"])
                    for name, pick in sorted(itf_state.get("mbt::nondetPicks", {}).items())
                    if pick.get("tag") == "Some"
                }
                key = (previous, current, taken, canonical(args))
                if key not in transitions:
                    transitions[key] = {
                        "id": f"transition:{len(transitions)}",
                        "from": previous,
                        "to": current,
                        "action": action_ids[taken],
                        "args": args,
                        "observedCount": 0,
                        "origin": "tool-output",
                    }
                transitions[key]["observedCount"] += 1
                steps += 1
            previous = current
    result = list(states.values())
    if label:
        seen: dict[str, int] = {}
        for s in result:
            seen[s["label"]] = seen.get(s["label"], 0) + 1
        for s in result:
            if seen[s["label"]] > 1:
                suffix = f" #{s['id'].removeprefix('state:')}"
                s["label"] += suffix
                s["labelLines"][-1] += suffix
    return result, list(transitions.values()), steps


def compact_itf(v: Any, variants: dict[str, str] | None = None) -> str:
    """Short rendering for labels: strings unquoted, variants by tag or by their display name in `variants`."""
    names = variants or {}
    if isinstance(v, str):
        return v
    if isinstance(v, dict):
        if "#map" in v:
            return "{" + ", ".join(f"{compact_itf(k, names)}: {compact_itf(x, names)}" for k, x in v["#map"]) + "}"
        if "#set" in v:
            return "{" + ", ".join(compact_itf(x, names) for x in v["#set"]) + "}"
        if "#tup" in v:
            return "(" + ", ".join(compact_itf(x, names) for x in v["#tup"]) + ")"
        if set(v) == {"tag", "value"}:
            inner, tag = v["value"], names.get(v["tag"], v["tag"])
            return tag if isinstance(inner, dict) and inner.get("#tup") == [] else f"{tag}({compact_itf(inner, names)})"
    return format_itf(v)


def label_text(groups: list[list[str]]) -> str:
    """A state label on one line: entries within a group joined by ` · `, groups by ` | `."""
    return " | ".join(" · ".join(g) for g in groups)


def state_labeler(
    var_names: list[str], key_types: dict[str, str | None], variants: dict[str, str] | None = None
) -> Callable[[dict[str, Any]], list[list[str]]]:
    """Label a state by grouping map-typed variables that share a declared key type.

    Within a group each key is one entry, with the first variable's value and
    the other variables' values in parentheses (`c1: Loaned(m2)`); a missing
    entry is shown as `-`, and the parentheses are omitted when every other
    variable lacks the key. Each other variable is a group of its own, with
    the entry `name=value`.
    """
    groups: dict[str, list[str]] = {}
    for name in var_names:
        if key_types.get(name):
            groups.setdefault(key_types[name], []).append(name)

    def label(values: dict[str, Any]) -> list[list[str]]:
        parts: list[list[str]] = []
        for names in groups.values():
            maps = {n: {canonical(k): (k, x) for k, x in values[n].get("#map", [])} for n in names}
            keys = sorted({k for m in maps.values() for k in m})
            entries = []
            for k in keys:
                key_value = next(m[k][0] for m in maps.values() if k in m)
                vals = [compact_itf(maps[n][k][1], variants) if k in maps[n] else "-" for n in names]
                rest = vals[1:] if any(v != "-" for v in vals[1:]) else []
                entries.append(f"{compact_itf(key_value, variants)}: {vals[0]}" + (f"({', '.join(rest)})" if rest else ""))
            parts.append(entries or [f"{', '.join(names)}: empty"])
        parts += [[f"{n}={compact_itf(values[n], variants)}"] for n in var_names if not key_types.get(n)]
        return parts

    return label


def quint_run(quint: list[str], path: Path, rel: str, sim: dict[str, Any], init: str, step: str, extra: list[str]):
    argv = [
        *quint, "run", "--backend", "typescript", "--seed", str(sim["seed"]),
        "--max-samples", str(sim["maxSamples"]), "--max-steps", str(sim["maxSteps"]),
        "--init", init, "--step", step, "--verbosity", "1", *extra, str(path),
    ]
    proc = run_tool(argv, "quint")
    if "[ok]" in proc.stdout and proc.returncode == 0:
        return "no-violation-found"
    if "[violation]" in proc.stdout:
        return "violation-found"
    raise tool_failed("quint", proc, rel)


def build_quint_view(model_dir: Path, config: dict[str, Any], workdir: Path) -> dict[str, Any]:
    qcfg = config["quint"]
    path = model_dir / qcfg["source"]
    rel = path.relative_to(ROOT).as_posix()
    text = path.read_text(encoding="utf-8")
    lines = text.splitlines()
    doc = lambda line, members=(): doc_above(lines, line, ("///", "//"), rel, members)  # noqa: E731
    quint = find_quint()

    ir_path, sm_path = workdir / "quint-ir.json", workdir / "quint-sourcemap.json"
    proc = run_tool([*quint, "parse", "--out", str(ir_path), "--source-map", str(sm_path), str(path)], "quint")
    if proc.returncode != 0 or not ir_path.exists():
        raise tool_failed("quint", proc, rel)
    proc = run_tool([*quint, "typecheck", str(path)], "quint")
    if proc.returncode != 0:
        raise tool_failed("quint", proc, rel)
    ir = json.loads(ir_path.read_text(encoding="utf-8"))
    sm = SourceMap(json.loads(sm_path.read_text(encoding="utf-8")), text)
    if len(ir["modules"]) != 1:
        raise unsupported(rel, 1, "more than one Quint module per file")
    module = ir["modules"][0]
    decls = {d["name"]: d for d in module["declarations"] if "name" in d}

    def require(name: str, what: str) -> dict[str, Any]:
        if name not in decls:
            raise GenerationError(
                "CONFIG_INVALID", "input", f"{what} {name!r} is not declared in {rel}.",
                "Fix the name in model.json or the model.", (model_dir / "model.json").relative_to(ROOT).as_posix(),
            )
        return decls[name]

    require(qcfg["init"], "init action")
    require(qcfg["step"], "step action")
    variables = []
    for d in module["declarations"]:
        if d["kind"] == "var":
            span = sm.span(d)
            var_doc = doc(span["startLine"])
            variables.append({
                "id": f"var:{d['name']}",
                "name": d["name"],
                "displayName": var_doc.display_name,
                "type": sm.slice(d["typeAnnotation"]),
                "description": var_doc.description,
                "span": span,
                "origin": "tool-output",
            })
    actions = []
    for d in module["declarations"]:
        if d["kind"] == "def" and d.get("qualifier") == "action":
            role = "init" if d["name"] == qcfg["init"] else "step" if d["name"] == qcfg["step"] else "action"
            actions.append(quint_action(d, sm, role, doc))
    actions.sort(key=lambda a: a["span"]["startLine"])
    # Sum-type variants cannot carry their own comment; the type's comment names them with `@label <variant> = ...`.
    variant_names: dict[str, str] = {}
    for d in module["declarations"]:
        if d["kind"] == "typedef" and (d.get("type") or {}).get("kind") == "sum":
            variants = [f["fieldName"] for f in d["type"]["fields"]["fields"]]
            variant_names.update(doc(sm.span(d)["startLine"], variants).members)

    sim = qcfg["simulation"]
    invariants = []
    for name in qcfg["invariants"]:
        d = require(name, "invariant")
        outcome = quint_run(quint, path, rel, sim, qcfg["init"], qcfg["step"], ["--invariant", name])
        span = sm.span(d)
        inv_doc = doc(span["startLine"])
        invariants.append({
            "id": f"inv:{name}",
            "name": name,
            "displayName": inv_doc.display_name,
            "description": inv_doc.description,
            "span": span,
            "origin": "tool-output",
            "check": {
                "evidence": "sampled-check",
                "outcome": outcome,
                "seed": str(sim["seed"]),
                "maxSamples": sim["maxSamples"],
                "maxSteps": sim["maxSteps"],
            },
        })

    trace_dir = workdir / "traces"
    trace_dir.mkdir()
    quint_run(
        quint, path, rel, sim, qcfg["init"], qcfg["step"],
        ["--no-invariant", "--mbt", "--n-traces", str(sim["maxSamples"]), "--out-itf", str(trace_dir / "t_{seq}.itf.json")],
    )
    trace_files = sorted(trace_dir.glob("t_*.itf.json"), key=lambda p: int(re.search(r"(\d+)", p.stem).group(1)))
    traces = [json.loads(p.read_text(encoding="utf-8"))["states"] for p in trace_files]
    action_ids = {a["name"]: a["id"] for a in actions}
    var_names = [v["name"] for v in variables]
    key_types = {
        d["name"]: (sm.slice(d["typeAnnotation"]["arg"]) if d["typeAnnotation"].get("kind") == "fun" else None)
        for d in module["declarations"]
        if d["kind"] == "var"
    }
    states, transitions, steps = build_state_graph(
        traces, var_names, action_ids, state_labeler(var_names, key_types, variant_names)
    )

    return {
        "contractVersion": CONTRACT_VERSION,
        "modelId": config["id"],
        "kind": "quint",
        "title": config["title"],
        "source": source_info(path, module["name"]),
        "generation": {
            "generator": GENERATOR,
            "tools": [{
                "name": "quint",
                "version": tool_version([*quint, "--version"], "quint"),
                "invocation": "quint parse --source-map; quint typecheck; quint run --backend typescript",
            }],
            "checks": statements(
                ("quint.typecheck", "quint typecheck accepted the model."),
                ("quint.config-declared", "Every configured invariant and the init/step actions are declared."),
            ),
            "notes": statements(
                ("quint.observed-only", "States and transitions are those observed in the simulation traces; other reachable states may exist."),
                ("quint.unobserved-not-disabled", "An action without an observed transition from a state was not observed there; that does not show it is disabled."),
                ("quint.sampled-not-proof", "Invariant results are sampled checks (random simulation), not proofs."),
                ("quint.state-labels", "State labels list map-typed variables grouped by declared key type: each key once, the first variable's value, then the others in parentheses when present."),
                ("descriptions-from-comments", "Descriptions and display names come from the comment lines directly above each declaration; `@label` lines give the display names."),
            ),
        },
        "correspondences": [],
        "variables": variables,
        "actions": actions,
        "invariants": invariants,
        "simulation": {
            "evidence": "observed-execution",
            "invocation": f"quint run --backend typescript --mbt --no-invariant --seed {sim['seed']} "
            f"--max-samples {sim['maxSamples']} --n-traces {sim['maxSamples']} --max-steps {sim['maxSteps']}",
            "seed": str(sim["seed"]),
            "maxSamples": sim["maxSamples"],
            "maxSteps": sim["maxSteps"],
            "traceCount": len(traces),
            "stepCount": steps,
        },
        "states": states,
        "transitions": transitions,
    }


# ----------------------------------------------------------------- assembly


def attach_correspondences(model_dir: Path, config: dict[str, Any], alloy: dict, quint: dict) -> None:
    name = config.get("correspondences")
    if not name:
        return
    path = model_dir / name
    rel = path.relative_to(ROOT).as_posix()
    entries = json.loads(path.read_text(encoding="utf-8"))
    alloy_ids = {e["id"] for key in ("signatures", "relations", "paragraphs") for e in alloy[key]}
    quint_ids = {e["id"] for key in ("variables", "actions", "invariants") for e in quint[key]}
    for i, e in enumerate(entries):
        if e.get("alloy") not in alloy_ids or e.get("quint") not in quint_ids or not e.get("label"):
            raise GenerationError(
                "CORRESPONDENCE_INVALID", "input", f"Entry {i} refers to an unknown element or lacks a label.",
                "Use element ids from the generated JSON (e.g. sig:Copy, var:status).", rel,
            )
        common = {"label": e["label"], "origin": "manual-annotation", "semanticStatus": "unverified"}
        alloy["correspondences"].append({"localId": e["alloy"], "targetView": "quint", "targetId": e["quint"], **common})
        quint["correspondences"].append({"localId": e["quint"], "targetView": "alloy", "targetId": e["alloy"], **common})


def load_config(path: Path) -> dict[str, Any]:
    rel = path.relative_to(ROOT).as_posix()
    try:
        config = json.loads(path.read_text(encoding="utf-8"))
        for key in ("id", "title", "description", "alloy", "quint"):
            config[key]  # noqa: B018 - presence check
        return config
    except (json.JSONDecodeError, KeyError, TypeError) as exc:
        raise GenerationError(
            "CONFIG_INVALID", "input", f"Model config is invalid: {exc}",
            "Provide id, title, description, alloy and quint as in models/library-lending/model.json.", rel,
        ) from exc


def generate(models_dir: Path) -> dict[str, str]:
    """Return {relative output path: JSON text} for every model."""
    outputs: dict[str, str] = {}
    manifest = {"contractVersion": CONTRACT_VERSION, "models": []}
    for config_path in sorted(models_dir.glob("*/model.json")):
        config = load_config(config_path)
        with tempfile.TemporaryDirectory(prefix="model-explorer-") as tmp:
            alloy = build_alloy_view(config_path.parent, config, Path(tmp))
        with tempfile.TemporaryDirectory(prefix="model-explorer-") as tmp:
            quint = build_quint_view(config_path.parent, config, Path(tmp))
        attach_correspondences(config_path.parent, config, alloy, quint)
        mid = config["id"]
        outputs[f"public/data/{mid}.alloy.json"] = dump(alloy)
        outputs[f"public/data/{mid}.quint.json"] = dump(quint)
        manifest["models"].append({
            "id": mid,
            "title": config["title"],
            "description": config["description"],
            "views": {"alloy": f"{mid}.alloy.json", "quint": f"{mid}.quint.json"},
        })
    outputs["public/data/manifest.json"] = dump(manifest)
    return outputs


def dump(value: Any) -> str:
    return json.dumps(value, indent=2, ensure_ascii=False) + "\n"


def plan_changes(outputs: dict[str, str]) -> list[dict[str, str]]:
    changes = []
    for rel, content in outputs.items():
        target = ROOT / rel
        if not target.exists():
            changes.append({"path": rel, "change": "created"})
        elif target.read_text(encoding="utf-8") != content:
            changes.append({"path": rel, "change": "modified"})
    return changes


def write_atomically(rel: str, content: str) -> None:
    target = ROOT / rel
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=target.parent, prefix=f".{target.name}.")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(content)
        os.replace(tmp, target)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


# ---------------------------------------------------------------------- CLI


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="generate_data.py",
        description="Regenerate public/data/*.json from models/*/model.json using the Alloy and Quint CLIs.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="requires:\n  alloy on PATH (or ALLOY_BIN), its jar beside it (or ALLOY_JAR), java on PATH,\n  and `npm ci` for Quint\n\nexit codes:\n"
        + "\n".join(f"  {code:<3} {meaning}" for code, meaning in EXIT_MEANINGS),
    )
    parser.add_argument("--format", choices=("text", "json"), default="text", help="output format (default: text)")
    parser.add_argument("--dry-run", action="store_true", help="report the files that would change without writing")
    return parser.parse_args(argv)


def main(argv: list[str]) -> int:
    args = parse_args(argv)
    changes: list[dict[str, str]] = []
    written: list[dict[str, str]] = []
    try:
        outputs = generate(ROOT / "models")
        changes = plan_changes(outputs)
        if not args.dry_run:
            for change in changes:
                try:
                    write_atomically(change["path"], outputs[change["path"]])
                except OSError as exc:
                    raise GenerationError(
                        "OUTPUT_WRITE_FAILED", "filesystem", f"Could not write {change['path']}: {exc.strerror}",
                        "Check that public/data is writable and run again.", change["path"],
                    ) from exc
                written.append(change)
        result = {"outputs": sorted(outputs), "upToDate": not changes}
        return emit_success(args, result, changes if args.dry_run else written)
    except GenerationError as err:
        return emit_error(args, err, written)
    except Exception as exc:  # noqa: BLE001 - last-resort classification
        err = GenerationError("INTERNAL_ERROR", "internal", f"{type(exc).__name__}: {exc}", None)
        return emit_error(args, err, written)


def emit_success(args, result, file_changes) -> int:
    if args.format == "json":
        print(json.dumps(envelope("success", 0, args, file_changes) | {"result": result}, indent=2))
    else:
        verb = "would change" if args.dry_run else "changed"
        if not file_changes:
            print(f"up to date: {len(result['outputs'])} files")
        for c in file_changes:
            print(f"{verb}: {c['path']} ({c['change']})")
    return 0


def emit_error(args, err: GenerationError, file_changes) -> int:
    code = EXIT[err.category]
    error = {
        "code": err.code,
        "category": err.category,
        "message": err.message,
        "recoverable": err.recovery is not None,
        **({"recovery": err.recovery} if err.recovery else {}),
        **({"location": {"path": err.path, **({"line": err.line} if err.line else {})}} if err.path else {}),
    }
    if args.format == "json":
        print(json.dumps(envelope("error", code, args, file_changes) | {"error": error}, indent=2), file=sys.stderr)
    else:
        where = f" ({err.path}{':' + str(err.line) if err.line else ''})" if err.path else ""
        print(f"error[{err.code}]{where}: {err.message}", file=sys.stderr)
        if err.recovery:
            print(f"  recovery: {err.recovery}", file=sys.stderr)
        for c in file_changes:
            print(f"  already {c['change']}: {c['path']}", file=sys.stderr)
    return code


def envelope(status: str, code: int, args, file_changes) -> dict[str, Any]:
    return {
        "schemaVersion": ENVELOPE_VERSION,
        "status": status,
        "command": "generate-data",
        "exitCode": code,
        "dryRun": args.dry_run,
        "fileChanges": file_changes,
        "warnings": [],
        "logs": [],
    }


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
