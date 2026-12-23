"""Tests for scripts/generate_data.py. Run: python3 -m unittest discover -s scripts -p 'test_*.py'"""
from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

from hypothesis import given, settings
from hypothesis import strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent))
import generate_data as g  # noqa: E402


class AlloyExtractorTest(unittest.TestCase):
    def test_signatures_fields_and_multiplicities(self):
        src = (
            "module m\n"
            "// People.\n"
            "abstract sig Person {}\n"
            "sig Member extends Person {\n"
            "  card, spare: lone Card,\n"
            "  friends: set Member,\n"
            "  home: Address\n"
            "}\n"
            "one sig Desk {}\n"
            "sig Card, Address {}\n"
        )
        out = g.extract_alloy("m.als", src)
        sigs = {s["name"]: s for s in out["signatures"]}
        self.assertEqual(set(sigs), {"Person", "Member", "Desk", "Card", "Address"})
        self.assertTrue(sigs["Person"]["abstract"])
        self.assertEqual(sigs["Person"]["description"], "People.")
        self.assertEqual(sigs["Member"]["parent"], "sig:Person")
        self.assertEqual(sigs["Member"]["span"], {"startLine": 4, "endLine": 8})
        self.assertEqual(sigs["Desk"]["multiplicity"], "one")
        rels = {r["name"]: (r["from"], r["to"], r["multiplicity"]) for r in out["relations"]}
        self.assertEqual(rels, {
            "card": ("sig:Member", "sig:Card", "lone"),
            "spare": ("sig:Member", "sig:Card", "lone"),
            "friends": ("sig:Member", "sig:Member", "set"),
            "home": ("sig:Member", "sig:Address", "one"),
        })

    def test_paragraphs_references_and_commands(self):
        src = (
            "sig A { f: one B }\nsig B {}\n"
            "fact { all a: A | some a.f }\n"
            "pred p[x: B] { no x }\n"
            "assert q { all a: A | one a.f }\n"
            "run p for 2 expect 1\ncheck q for 3 expect 0\nrun {} for 1\n"
        )
        out = g.extract_alloy("m.als", src)
        paras = {p["id"]: p["references"] for p in out["paragraphs"]}
        self.assertEqual(paras, {
            "fact:fact@L3": ["sig:A", "field:A.f"],
            "pred:p": ["sig:B"],
            "assert:q": ["sig:A", "field:A.f"],
        })
        cmds = [(c["kind"], c["name"], c["target"], c["expect"]) for c in out["commands"]]
        self.assertEqual(cmds, [("run", "p", "pred:p", 1), ("check", "q", "assert:q", 0), ("run", "run$3", None, None)])

    def test_comment_text_is_not_parsed(self):
        out = g.extract_alloy("m.als", "/* sig Ghost {} */\n-- fun f: Int { 1 }\nsig Real {}\n")
        self.assertEqual([s["name"] for s in out["signatures"]], ["Real"])

    def test_unsupported_constructs_fail_with_location(self):
        cases = {
            "sig A {}\nfun f: A { A }\n": 2,
            "sig A { n: Int }\n": 1,
            "sig A { r: A -> A }\n": 1,
            "sig A {}\nsig B in A {}\n": 2,
            "sig A {} { some A }\n": 1,
        }
        for src, line in cases.items():
            with self.subTest(src=src):
                with self.assertRaises(g.GenerationError) as ctx:
                    g.extract_alloy("m.als", src)
                self.assertEqual(ctx.exception.code, "MODEL_UNSUPPORTED_CONSTRUCT")
                self.assertEqual((ctx.exception.path, ctx.exception.line), ("m.als", line))


class ItfFormatTest(unittest.TestCase):
    def test_quint_like_rendering(self):
        unit = {"#tup": []}
        value = {"#map": [["c2", {"tag": "Loaned", "value": unit}], ["c1", {"tag": "Available", "value": unit}]]}
        self.assertEqual(g.format_itf(value), 'Map("c1" -> Available, "c2" -> Loaned)')
        self.assertEqual(g.format_itf({"#set": [{"#bigint": "2"}, {"#bigint": "1"}]}), "Set(1, 2)")
        self.assertEqual(g.format_itf({"tag": "Some", "value": "m1"}), 'Some("m1")')
        self.assertEqual(g.format_itf({"#tup": [True, "a"]}), '(true, "a")')
        self.assertEqual(g.format_itf({"a": {"#bigint": "-3"}}), "{ a: -3 }")


# ------------------------------------------------ property: trace aggregation
#
# Requirement: the state graph shows exactly the observed states and steps.
# Oracle: semantic equality of ITF values (maps/sets compared as sets), computed
# independently of the implementation's canonicalisation.

VARS = ["x", "y"]
ACTIONS = {"inc": "action:inc", "dec": "action:dec"}
small_int = st.integers(-2, 2).map(lambda n: {"#bigint": str(n)})
small_map = st.dictionaries(st.sampled_from(["k1", "k2", "k3"]), small_int, max_size=3).flatmap(
    lambda d: st.permutations(list(d.items())).map(lambda items: {"#map": [[k, v] for k, v in items]})
)
value = st.one_of(small_int, small_map)
pick = st.one_of(
    st.just({"tag": "None", "value": {"#tup": []}}),
    st.sampled_from(["a", "b"]).map(lambda v: {"tag": "Some", "value": v}),
)


def itf_state(action: str):
    return st.fixed_dictionaries({
        "x": value,
        "y": value,
        "mbt::actionTaken": st.just(action),
        "mbt::nondetPicks": st.fixed_dictionaries({"p": pick}),
    })


trace = st.tuples(itf_state("init"), st.lists(st.sampled_from(list(ACTIONS)).flatmap(itf_state), max_size=5)).map(
    lambda t: [t[0], *t[1]]
)


def semantic(v):
    if isinstance(v, dict) and "#map" in v:
        return ("map", frozenset((semantic(k), semantic(x)) for k, x in v["#map"]))
    if isinstance(v, dict) and "#bigint" in v:
        return int(v["#bigint"])
    return v


def semantic_state(s):
    return tuple(semantic(s[name]) for name in VARS)


class StateGraphPropertyTest(unittest.TestCase):
    @settings(max_examples=300, deadline=None)
    @given(st.lists(trace, max_size=6))
    def test_graph_is_exactly_the_observed_states_and_steps(self, traces):
        states, transitions, steps = g.build_state_graph(traces, VARS, ACTIONS)
        all_states = [s for t in traces for s in t]

        # distinct states <-> semantically distinct valuations
        self.assertEqual(len(states), len({semantic_state(s) for s in all_states}))
        self.assertEqual(sum(s["observedCount"] for s in states), len(all_states))
        self.assertEqual(steps, sum(len(t) - 1 for t in traces))
        self.assertEqual(sum(t["observedCount"] for t in transitions), steps)

        # every trace replays as a walk through the graph
        id_of = {}
        for s in states:
            members = {semantic_state(x) for x in all_states if g.format_itf(x["x"]) == s["values"]["x"]
                       and g.format_itf(x["y"]) == s["values"]["y"]}
            self.assertEqual(len(members), 1, "a state node must stand for exactly one valuation")
            id_of[members.pop()] = s["id"]
        edges = {(t["from"], t["to"], t["action"], json.dumps(t["args"], sort_keys=True)) for t in transitions}
        self.assertEqual(len(edges), len(transitions), "transitions must be distinct")
        initial = {s["id"] for s in states if s["initial"]}
        self.assertEqual(initial, {id_of[semantic_state(t[0])] for t in traces})
        for t in traces:
            for prev, cur in zip(t, t[1:]):
                args = {k: g.format_itf(p["value"]) for k, p in cur["mbt::nondetPicks"].items() if p["tag"] == "Some"}
                key = (id_of[semantic_state(prev)], id_of[semantic_state(cur)], ACTIONS[cur["mbt::actionTaken"]],
                       json.dumps(args, sort_keys=True))
                self.assertIn(key, edges)

    def test_unknown_action_is_rejected(self):
        bad = [[{"x": 1, "y": 1, "mbt::actionTaken": "init"}, {"x": 2, "y": 1, "mbt::actionTaken": "nope"}]]
        with self.assertRaises(g.GenerationError) as ctx:
            g.build_state_graph(bad, VARS, ACTIONS)
        self.assertEqual(ctx.exception.code, "TOOL_OUTPUT_UNEXPECTED")


if __name__ == "__main__":
    unittest.main()
