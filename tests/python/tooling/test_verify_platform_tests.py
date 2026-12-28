"""Test the platform-specific CI result checks.

Code version: v1.0.0
"""

from xml.etree import ElementTree

import pytest

from scripts.verify_platform_tests import MACOS, SIBLING, verify_report


@pytest.mark.parametrize("suite", ["macos", "javascript"])
@pytest.mark.parametrize("outcome", ["passed", "missing", "duplicate", "wrong_source", "skipped", "failure", "error"])
def test_require_one_real_pass_per_platform_case(tmp_path, suite, outcome):
    root = ElementTree.Element("testsuites")
    if suite == "macos":
        tests = ElementTree.SubElement(root, "testsuite")
        for module, name in sorted(MACOS):
            ElementTree.SubElement(tests, "testcase", classname=module, name=name)
        assert len(tests) == 3
        target = tests[0]
        source = "classname"
    else:
        tests = root
        ElementTree.SubElement(tests, "testcase", name="unrelated")
        target = ElementTree.SubElement(tests, "testcase", file=f"/runner/{SIBLING[0]}", name=SIBLING[1])
        source = "file"
    if outcome == "missing":
        tests.remove(target)
    elif outcome == "duplicate":
        tests.append(target)
    elif outcome == "wrong_source":
        target.set(source, "unrelated")
    elif outcome != "passed":
        ElementTree.SubElement(target, outcome)
    report = tmp_path / "platform.xml"
    ElementTree.ElementTree(root).write(report)
    if outcome == "passed":
        verify_report(suite, report)
    else:
        with pytest.raises(ValueError):
            verify_report(suite, report)
