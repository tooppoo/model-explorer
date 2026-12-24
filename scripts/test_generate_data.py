"""Tests for scripts/generate_data.py. Run: python3 -m unittest discover -s scripts -p 'test_*.py'"""
from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from hypothesis import given, settings
from hypothesis import strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent))
import generate_data as g  # noqa: E402


def extract_alloy(src: str) -> dict:
    """Run Alloy's parser (Java and Alloy from mise.toml) on `src` and map it as the generator does."""
    with tempfile.TemporaryDirectory() as d:
        path = Path(d) / "m.als"
        path.write_text(src, encoding="utf-8")
        return g.extract_alloy("m.als", src, g.parse_alloy(path, "m.als"))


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
        out = extract_alloy(src)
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
        self.assertEqual({x["origin"] for x in [*out["signatures"], *out["relations"]]}, {"tool-output"})

    def test_fields_of_a_multi_name_signature_belong_to_each_name(self):
        out = extract_alloy("sig A, B { f: one C }\nsig C {}\n")
        self.assertEqual([r["id"] for r in out["relations"]], ["field:A.f", "field:B.f"])

    def test_paragraphs_references_and_commands(self):
        src = (
            "sig A { f: one B }\nsig B {}\n"
            "fact { all a: A | some a.f }\n"
            "pred p[x: B] { no x }\n"
            "assert q { all a: A | one a.f }\n"
            "run p for 2 expect 1\ncheck q for 3 expect 0\nrun {} for 1\n"
        )
        out = extract_alloy(src)
        paras = {p["id"]: p["references"] for p in out["paragraphs"]}
        self.assertEqual(paras, {
            "fact:fact@L3": ["sig:A", "field:A.f"],
            "pred:p": ["sig:B"],
            "assert:q": ["sig:A", "field:A.f"],
        })
        cmds = [(c["kind"], c["name"], c["target"], c["expect"]) for c in out["commands"]]
        self.assertEqual(cmds, [("run", "p", "pred:p", 1), ("check", "q", "assert:q", 0), ("run", "run$3", None, None)])

    def test_references_are_what_the_names_resolve_to(self):
        src = (
            "sig A { f: one C }\nsig B { f: one C }\nsig C {}\n"
            # `a.f` is A's f, not B's; the parameter named B is not the signature B.
            "pred p[a: A, B: C] { some a.f and some B }\n"
            "-- C is only mentioned in this comment.\n"
            "assert q { all a: A | one a.f }\n"
        )
        paras = {p["id"]: p["references"] for p in extract_alloy(src)["paragraphs"]}
        self.assertEqual(paras, {"pred:p": ["sig:A", "sig:C", "field:A.f"], "assert:q": ["sig:A", "field:A.f"]})

    def test_comment_text_is_not_parsed(self):
        out = extract_alloy("/* sig Ghost {} */\n-- fun f: Int { 1 }\nsig Real {}\n")
        self.assertEqual([s["name"] for s in out["signatures"]], ["Real"])

    def test_unsupported_constructs_fail_with_location(self):
        cases = {
            "sig A {}\nfun f: A { A }\n": 2,
            "sig A { n: Int }\n": 1,
            "sig A { r: A -> A }\n": 1,
            "sig A {}\nsig B in A {}\n": 2,
            "sig A {} { some A }\n": 1,
            "open util/ordering[A]\nsig A {}\n": 1,
            "sig A {}\nlet twice[x] = x + x\n": 2,
            "enum Color { Red, Green }\n": 1,
            "sig A {}\nvar sig B {}\n": 2,
            "sig A {\n  var f: lone A\n}\n": 2,
        }
        for src, line in cases.items():
            with self.subTest(src=src):
                with self.assertRaises(g.GenerationError) as ctx:
                    extract_alloy(src)
                self.assertEqual(ctx.exception.code, "MODEL_UNSUPPORTED_CONSTRUCT")
                self.assertEqual((ctx.exception.path, ctx.exception.line), ("m.als", line))

    def test_a_model_alloy_rejects_stops_generation_at_alloys_line(self):
        with self.assertRaises(g.GenerationError) as ctx:
            extract_alloy("sig A {}\nsig B { f: one Missing }\n")
        self.assertEqual((ctx.exception.code, ctx.exception.path, ctx.exception.line), ("TOOL_FAILED", "m.als", 2))
        self.assertIn("Missing", ctx.exception.message)

    def test_missing_java_is_an_environment_error(self):
        with mock.patch.dict(os.environ, {"PATH": ""}):
            with self.assertRaises(g.GenerationError) as ctx:
                extract_alloy("sig A {}\n")
        self.assertEqual((ctx.exception.code, ctx.exception.category), ("TOOL_NOT_FOUND", "environment"))


class DocCommentTest(unittest.TestCase):
    def doc(self, src: str, line: int, markers=("///", "//"), members=()):
        return g.doc_above(src.splitlines(), line, markers, "m.qnt", members)

    def test_label_lines_name_the_declaration_and_its_members(self):
        src = (
            "/// @label 貸出状態\n"
            "/// 本の貸出状態。\n"
            "/// @label Available = 貸出可能\n"
            "// @label Loaned = 貸出中\n"
            "type CopyStatus = Available | Loaned\n"
        )
        d = self.doc(src, 5, members=["Available", "Loaned"])
        self.assertEqual(d, g.Doc("本の貸出状態。", "貸出状態", {"Available": "貸出可能", "Loaned": "貸出中"}))

    def test_a_label_may_contain_spaces_and_equals_signs_after_the_member(self):
        d = self.doc("// @label 貸出 状態\n// @label m = 会員 = 借り手\naction a(m: str): bool = true\n", 3, members=["m"])
        self.assertEqual((d.display_name, d.members), ("貸出 状態", {"m": "会員 = 借り手"}))

    def test_without_labels_the_comment_is_the_description(self):
        self.assertEqual(self.doc("// Lending status.\nvar status: int\n", 2), g.Doc("Lending status.", None, {}))
        self.assertEqual(self.doc("var status: int\n", 1), g.Doc(None, None, {}))

    def test_alloy_comment_markers(self):
        d = g.doc_above(["-- @label 会員", "// A member.", "sig Member {}"], 3, ("//", "--"), "m.als")
        self.assertEqual(d, g.Doc("A member.", "会員", {}))

    def test_invalid_labels_stop_generation_at_their_line(self):
        cases = [
            ("// @label\nvar x: int\n", 2, (), 1),
            ("// @label X\n// @label Y\nvar x: int\n", 3, (), 2),
            ("// @label Lent = 貸出中\ntype S = A | B\n", 2, ("A", "B"), 1),
            ("// @label A = 一\n// @label A = 二\ntype S = A | B\n", 3, ("A", "B"), 2),
        ]
        for src, line, members, bad_line in cases:
            with self.subTest(src=src):
                with self.assertRaises(g.GenerationError) as ctx:
                    self.doc(src, line, members=members)
                self.assertEqual((ctx.exception.code, ctx.exception.line), ("MODEL_INVALID_LABEL", bad_line))

    def test_alloy_declarations_carry_display_names(self):
        src = (
            "// @label 会員\n"
            "sig Member {\n"
            "  // @label 借りている本\n"
            "  holds: set Copy\n"
            "}\n"
            "sig Copy {}\n"
            "// @label 貸出可能\n"
            "pred free[c: Copy] { no holds.c }\n"
            "// @label 貸出可能な本がある\n"
            "run free for 2\n"
        )
        out = extract_alloy(src)
        self.assertEqual([s["displayName"] for s in out["signatures"]], ["会員", None])
        self.assertEqual(out["relations"][0]["displayName"], "借りている本")
        self.assertEqual(out["paragraphs"][0]["displayName"], "貸出可能")
        self.assertEqual(out["commands"][0]["displayName"], "貸出可能な本がある")


class ItfFormatTest(unittest.TestCase):
    def test_quint_like_rendering(self):
        unit = {"#tup": []}
        value = {"#map": [["c2", {"tag": "Loaned", "value": unit}], ["c1", {"tag": "Available", "value": unit}]]}
        self.assertEqual(g.format_itf(value), 'Map("c1" -> Available, "c2" -> Loaned)')
        self.assertEqual(g.format_itf({"#set": [{"#bigint": "2"}, {"#bigint": "1"}]}), "Set(1, 2)")
        self.assertEqual(g.format_itf({"tag": "Some", "value": "m1"}), 'Some("m1")')
        self.assertEqual(g.format_itf({"#tup": [True, "a"]}), '(true, "a")')
        self.assertEqual(g.format_itf({"a": {"#bigint": "-3"}}), "{ a: -3 }")


class StateLabelTest(unittest.TestCase):
    unit = {"#tup": []}

    def variant(self, tag):
        return {"tag": tag, "value": self.unit}

    def test_maps_sharing_a_key_type_are_listed_per_key(self):
        label = g.state_labeler(["status", "borrower", "day"], {"status": "CopyId", "borrower": "CopyId", "day": None})
        values = {
            "status": {"#map": [["c2", self.variant("Available")], ["c1", self.variant("Loaned")]]},
            "borrower": {"#map": [["c1", "m2"]]},
            "day": {"#bigint": "3"},
        }
        self.assertEqual(label(values), [["c1: Loaned(m2)", "c2: Available"], ["day=3"]])
        self.assertEqual(g.label_text(label(values)), "c1: Loaned(m2) · c2: Available | day=3")

    def test_variants_are_shown_by_their_display_names(self):
        label = g.state_labeler(["status", "borrower"], {"status": "CopyId", "borrower": "CopyId"}, {"Loaned": "貸出中"})
        values = {
            "status": {"#map": [["本1", self.variant("Loaned")], ["本2", self.variant("Available")]]},
            "borrower": {"#map": [["本1", "会員2"]]},
        }
        self.assertEqual(g.label_text(label(values)), "本1: 貸出中(会員2) · 本2: Available")

    def test_a_missing_entry_is_marked_when_other_values_exist(self):
        label = g.state_labeler(["a", "b", "c"], {"a": "K", "b": "K", "c": "K"})
        values = {"a": {"#map": [["k", "A"]]}, "b": {"#map": []}, "c": {"#map": [["k", "C"]]}}
        self.assertEqual(label(values), [["k: A(-, C)"]])

    def test_maps_with_different_key_types_form_separate_groups(self):
        label = g.state_labeler(["copies", "members"], {"copies": "CopyId", "members": "MemberId"})
        values = {"copies": {"#map": [["c1", "x"]]}, "members": {"#map": []}}
        self.assertEqual(g.label_text(label(values)), "c1: x | members: empty")

    def test_colliding_labels_are_disambiguated_by_state_number(self):
        trace = [{"x": "1", "mbt::actionTaken": "init"}, {"x": {"#bigint": "1"}, "mbt::actionTaken": "inc"}]
        states, _, _ = g.build_state_graph([trace], ["x"], ACTIONS, g.state_labeler(["x"], {}))
        self.assertEqual([s["label"] for s in states], ["x=1 #0", "x=1 #1"])
        self.assertEqual([s["labelLines"] for s in states], [["x=1 #0"], ["x=1 #1"]])

    def test_label_lines_are_the_label_split_at_its_separators(self):
        trace = [{"s": {"#map": [["c1", "A"], ["c2", "B"]]}, "n": "0", "mbt::actionTaken": "init"}]
        states, _, _ = g.build_state_graph([trace], ["s", "n"], ACTIONS, g.state_labeler(["s", "n"], {"s": "C", "n": None}))
        self.assertEqual(states[0]["label"], "c1: A · c2: B | n=0")
        self.assertEqual(states[0]["labelLines"], ["c1: A", "c2: B", "n=0"])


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
        states, transitions, steps = g.build_state_graph(traces, VARS, ACTIONS, g.state_labeler(VARS, {}))
        self.assertEqual(len({s["label"] for s in states}), len(states), "distinct states must not share a label")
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

    @settings(max_examples=200, deadline=None)
    @given(st.dictionaries(st.sampled_from(["c1", "c2", "c3"]), st.sampled_from(["A", "B"]), max_size=3),
           st.dictionaries(st.sampled_from(["c1", "c2", "c3"]), st.sampled_from(["m1", "m2"]), max_size=3),
           st.randoms(use_true_random=False))
    def test_label_does_not_depend_on_map_entry_order(self, status, holder, rnd):
        label = g.state_labeler(["status", "holder"], {"status": "CopyId", "holder": "CopyId"})
        def as_map(d, shuffle):
            items = [[k, v] for k, v in d.items()]
            if shuffle:
                rnd.shuffle(items)
            return {"#map": items}
        self.assertEqual(label({"status": as_map(status, False), "holder": as_map(holder, False)}),
                         label({"status": as_map(status, True), "holder": as_map(holder, True)}))

    def test_unknown_action_is_rejected(self):
        bad = [[{"x": 1, "y": 1, "mbt::actionTaken": "init"}, {"x": 2, "y": 1, "mbt::actionTaken": "nope"}]]
        with self.assertRaises(g.GenerationError) as ctx:
            g.build_state_graph(bad, VARS, ACTIONS)
        self.assertEqual(ctx.exception.code, "TOOL_OUTPUT_UNEXPECTED")


if __name__ == "__main__":
    unittest.main()
