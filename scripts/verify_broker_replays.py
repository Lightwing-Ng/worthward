"""Require a single successful result for each portable broker file replay.

Code version: v1.0.0
"""

from collections import defaultdict
from pathlib import Path
import sys
from xml.etree import ElementTree


REQUIRED = {
    "futu": ("test_futuhk_monthly_statement_replay",),
    "longbridge_hk": (
        "test_hk_explicit_calibrations_survive_merge",
        "test_hk_fund_entries_and_source_rounding",
        "test_hk_contract_booking_dates_with_sparse_order_history",
    ),
    "longbridge_sg": (
        "test_sg_files_reconcile_fills_distributions_and_flat_positions",
        "test_sg_conversions_keep_both_legs_on_the_booking_date",
    ),
}


def verify_replays(report: Path) -> None:
    results = defaultdict(list)
    for case in ElementTree.parse(report).iter("testcase"):
        key = (case.get("classname"), case.get("name"))
        results[key].append(not any(child.tag in {"skipped", "failure", "error"} for child in case))

    incomplete = []
    for broker, tests in REQUIRED.items():
        module = f"tests.python.services.test_synthetic_{broker}_import"
        for test in tests:
            if results[module, test] != [True]:
                incomplete.append(f"{module}::{test}")
    if incomplete:
        raise ValueError("Expected one passing result per broker scenario: " + ", ".join(incomplete))


if __name__ == "__main__":
    verify_replays(Path(sys.argv[1]))
    print("All six synthetic broker import scenarios passed.")
