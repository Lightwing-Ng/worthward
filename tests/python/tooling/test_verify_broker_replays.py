"""Check the CI evidence boundary with synthetic pytest reports.

Code version: v1.0.0
"""

from xml.etree import ElementTree

import pytest

from scripts.verify_broker_replays import REQUIRED, verify_replays


@pytest.mark.parametrize("outcome", ["passed", "missing", "duplicate", "skipped", "failure", "error"])
def test_synthetic_broker_gate_requires_each_case_once(tmp_path, outcome):
    suite = ElementTree.Element("testsuite")
    for broker, names in REQUIRED.items():
        for name in names:
            ElementTree.SubElement(
                suite, "testcase", classname=f"tests.python.services.test_synthetic_{broker}_import", name=name,
            )
    assert len(suite) == 6
    first = suite[0]
    if outcome == "missing":
        # The same function name in a different module cannot replace a missing case.
        first.set("classname", "tests.python.services.unrelated")
    elif outcome == "duplicate":
        suite.append(first)
    elif outcome != "passed":
        ElementTree.SubElement(first, outcome)
    report = tmp_path / "outcomes.xml"
    ElementTree.ElementTree(suite).write(report)
    if outcome == "passed":
        verify_replays(report)
    else:
        with pytest.raises(ValueError, match=first.attrib["name"]):
            verify_replays(report)
