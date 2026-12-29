"""Create HK paired exports with sparse order history and a small cash residual.

Code version: v1.0.0
"""

from pathlib import Path

from tests.factories.longbridge import Order, fund_entry, write_longbridge_files


ACCOUNT = "H00000001"


def write_hk_exports(tmp_path: Path, *, extra_pairs: int = 0) -> tuple[Path, Path]:
    # The spreadsheet covers only the first round trip. The remaining contracts
    # must survive the import even when the workbook has a shorter history.
    entries = [
        fund_entry("Cash Deposit", "2000.00", "USD", "2025-01-06"),
        fund_entry("Cash Deposit", "800.00", "HKD", "2025-01-06"),
        fund_entry("Buy Contract-Stocks", "-100.00", "USD", "2025-01-08", "AAPL.US", "10 Shares"),
        fund_entry("Fees for Buy Trade", "-0.04", "USD", "2025-01-08", "AAPL.US"),
        fund_entry("Sell Contract-Stocks", "101.30", "USD", "2025-01-10", "AAPL.US", "-10 Shares"),
        fund_entry("Fees for Sell Trade", "-0.03", "USD", "2025-01-10", "AAPL.US"),
        fund_entry("Buy Contract-Stocks", "-100.00", "USD", "2025-01-13", "NVDA.US", "1 Shares"),
        fund_entry("Sell Contract-Stocks", "95.44", "USD", "2025-01-14", "NVDA.US", "-1 Shares"),
        fund_entry("Buy Contract-Stocks", "-100.00", "USD", "2025-01-15", "TQQQ.US", "1 Shares"),
        fund_entry("Sell Contract-Stocks", "107.89", "USD", "2025-01-16", "TQQQ.US", "-1 Shares"),
    ]
    for side, amount, day, shares in (
        ("Buy", "-1.00", "2025-01-21", "1 Shares"),
        ("Sell", "1.00", "2025-01-22", "-1 Shares"),
    ):
        entries.extend(
            fund_entry(f"{side} Contract-Stocks", amount, "USD", day, f"T{index:04d}.US", shares)
            for index in range(extra_pairs)
        )
    # The first three round trips net USD 4.56 after fees. The withdrawal leaves three cents.
    entries.extend([
        fund_entry("Cash Withdrawal", "-2004.53", "USD", "2025-01-24"),
        fund_entry("Cash Withdrawal", "-800.00", "HKD", "2025-01-24"),
    ])
    orders = [
        Order("HK-BUY", "AAPL", "Buy", 10, "10.00", "2025-01-07 09:30:00 ET", "2025-01-07 10:01:00 ET"),
        Order("HK-SELL", "AAPL", "Sell", 10, "10.13", "2025-01-08 09:30:00 ET", "2025-01-08 10:02:00 ET"),
    ]
    return write_longbridge_files(
        tmp_path, ACCOUNT, fund_details_text="2025.Jan\n" + "\n".join(entries), orders=orders,
    )
