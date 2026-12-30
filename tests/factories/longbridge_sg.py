"""Create a self-balancing SG export with four round trips per US ticker.

Code version: v1.0.0
"""

from decimal import Decimal
from pathlib import Path

from tests.factories.longbridge import Order, fund_entry, write_longbridge_files


ACCOUNT = "SG88880001"


def write_sg_exports(tmp_path: Path) -> tuple[Path, Path]:
    """Fund a USD portfolio with two paired conversions from different currencies."""
    entries = [
        fund_entry("Cash Deposit", "800.00", "HKD", "2025-01-03"),
        fund_entry("Cash Deposit", "500.00", "SGD", "2025-01-03"),
    ]
    for currency, debit, credit, rate in (
        ("HKD", "-800.00", "100.00", "0.1250"),
        ("SGD", "-500.00", "370.00", "0.7400"),
    ):
        description = f"FX FROM {currency} TO USD @ {rate}"
        entries.extend([
            fund_entry("Currency Conversion (Debit)", debit, currency, "2025-01-06", description),
            fund_entry("Currency Conversion (Credit)", credit, "USD", "2025-01-06", description),
        ])

    orders = []
    for bought, distribution, sold in (
        ("2025-01-13", "2025-01-14", "2025-01-15"),
        ("2025-04-14", None, "2025-04-16"),
        ("2025-06-09", "2025-06-10", "2025-06-11"),
        ("2025-10-13", None, "2025-10-15"),
    ):
        for ticker, buy_price, sell_price in (("TQQQ", "30.00", "32.00"), ("NVDA", "100.00", "99.00")):
            symbol = f"{ticker}.US"
            for day, side, price, shares in (
                (bought, "Buy", buy_price, 2),
                (sold, "Sell", sell_price, -2),
            ):
                orders.append(Order(
                    order_id=f"SG-{ticker}-{day}",
                    symbol=ticker,
                    side=side,
                    quantity=abs(shares),
                    price=price,
                    order_time=f"{day} 09:30:00 ET",
                    filled_time=f"{day} 09:32:00 ET",
                ))
                entries.extend([
                    fund_entry(
                        f"{side} Contract-Stocks", str(-shares * Decimal(price)),
                        "USD", day, symbol, f"{shares} Shares",
                    ),
                    fund_entry(f"Fees for {side} Trade", "-0.50", "USD", day, symbol),
                ])
            if distribution:
                entries.extend([
                    fund_entry(
                        "Cash Dividend", "1.00", "USD", distribution, symbol, "Cash dividend, Held: 2",
                    ),
                    fund_entry(
                        "Withholding Tax", "-0.30", "USD", distribution, symbol,
                        f"Withholding tax {distribution.replace('-', '')}",
                    ),
                ])

    orders.append(Order(
        order_id="SG-EXPIRED", symbol="NVDA", side="Sell", quantity=2, price="150.00",
        order_time="2025-01-14 09:30:00 ET", status="Expired",
    ))
    for month in ("02", "04", "06"):
        entries.append(fund_entry("KOL", "5.00", "USD", f"2025-{month}-12", "KOL Rewards"))
    for month in ("02", "03", "04", "05", "06", "07"):
        entries.append(fund_entry("Credit Interest", "1.00", "USD", f"2025-{month}-28"))

    # The round trips net to zero after fees. Add $15 of rewards, $6 of
    # interest and $2.80 of after-tax dividends to the $470 conversion proceeds.
    entries.append(fund_entry("Cash Withdrawal", "-493.80", "USD", "2025-10-20"))
    return write_longbridge_files(tmp_path, ACCOUNT, fund_details_text="\n".join(entries), orders=orders)
