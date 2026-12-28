"""Check the platform-specific cases in real pytest and Node JUnit reports.

Code version: v1.0.0
"""

import argparse
from collections import Counter
from pathlib import Path
from xml.etree import ElementTree


CASE_GUARD = "test_case_variant_output_cannot_reach_a_protected_store"
SIBLING = ("tests/js/shared/test_agent_optimization.mjs", "local sibling runtime copies remain byte-identical")
REQUIRED = {
    "filesystem": {
        ("tests.python.tooling.test_econometric_price_field_research", CASE_GUARD),
        ("tests.python.tooling.test_strategy_tune_options", CASE_GUARD),
    },
    "cpu": {(
        "tests.python.strategies.test_neural_price_field_tft",
        "test_tft_inference_batch_never_changes_an_earlier_origin",
    )},
    "mps": {(
        "tests.python.strategies.test_lstm_compute.LstmComputeTests",
        "test_confirmed_gpu_walk_forward_reports_mps_not_the_request",
    )},
    "javascript": {SIBLING},
}


def verify_report(suite: str, report: Path) -> None:
    """Require the complete macOS shard or the sibling check in the full JS suite."""
    expected = REQUIRED[suite]
    observed = Counter()
    for case in ElementTree.parse(report).iter("testcase"):
        name = case.get("name")
        if suite == "javascript":
            if name != SIBLING[1]:
                continue
            source = Path(case.get("file", ""))
            if not source.match(SIBLING[0]):
                raise ValueError(f"Unexpected sibling test location: {source}")
            key = SIBLING
        else:
            key = (case.get("classname"), name)
        if any(child.tag in {"skipped", "failure", "error"} for child in case):
            raise ValueError(f"Platform test did not pass: {key}")
        observed[key] += 1

    if observed != Counter(expected):
        raise ValueError(f"Expected one pass for each of {sorted(expected)}, got {dict(observed)}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("suite", choices=REQUIRED)
    parser.add_argument("report", type=Path)
    args = parser.parse_args()
    verify_report(args.suite, args.report)
    print(f"Verified every required {args.suite} platform test.")
