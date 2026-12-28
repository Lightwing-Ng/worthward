"""Generate anonymous Longbridge cash exports and native Excel order histories.

Code version: v1.0.1
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from decimal import Decimal
from io import BytesIO
from pathlib import Path

from openpyxl import Workbook


@dataclass(frozen=True)
class Order:
    order_id: str
    symbol: str
    side: str
    quantity: int
    price: str | Decimal | float
    order_time: str
    filled_time: str | None = None
    status: str = "Filled"
    market: str = "US"
    currency: str = "USD"
    stock_name: str = ""
    session: str = "RTH+Pre/Post-Mkt"


def fund_entry(flow: str, amount: str, currency: str, date: str, *extras: str) -> str:
    """Preserve the signed source precision and line order of a Fund Details entry."""
    return "\n".join((flow, f"{amount} {currency}", date.replace("-", "."), *extras))


def history_orders_workbook(orders: Iterable[Order]) -> bytes:
    """Build both sheets from independent order submission and execution times."""
    workbook = Workbook()
    history = workbook.active
    history.title = "Orders"
    # Preserve all export columns, including unused ones. Evidence reports
    # identify source fields by their native cell addresses.
    history.append([
        "Order Status", "Market", "Symbol", "Stock Name", "Direction", "Order Type",
        "Quantity", "Price", "Trigger Price", "Currency", "Order Time", "Avg Price",
        "Executed Qty", "Turnover", "Remaining Orders", "Canceled/Invalid Orders",
        "Validity", "Session", "Trigger Status", "Order No.", "Reason",
    ])
    log = workbook.create_sheet("Trade Log")
    log.append([
        "Order No.", "Market", "Symbol", "Stock Name", "Direction", "Time",
        "Order Status", "Price", "Quantity", "Message",
    ])
    for order in orders:
        price = Decimal(str(order.price))
        executed = order.quantity if order.status == "Filled" else 0
        name = order.stock_name or f"{order.symbol} Test Security"
        reason = f"Execution of {executed}" if executed else None
        history.append([
            order.status, order.market, order.symbol, name, order.side, "Limit",
            order.quantity, price, "--", order.currency, order.order_time,
            price if executed else 0, executed, price * executed, 0, order.quantity - executed,
            "Valid for the day", order.session, "Untriggered", order.order_id, reason,
        ])
        if executed and order.filled_time:
            log.append([
                order.order_id, order.market, order.symbol, name, order.side, order.filled_time,
                order.status, price, executed, reason,
            ])
    with BytesIO() as data:
        workbook.save(data)
        return data.getvalue()


def write_longbridge_files(
    tmp_path: Path,
    account: str,
    *,
    fund_details_text: str,
    orders: Iterable[Order],
) -> tuple[Path, Path]:
    """Write a new matched pair inside a caller-owned temporary directory."""
    fund = tmp_path / f"{account} Fund Details.txt"
    history = tmp_path / f"{account} Historyorders.xlsx"
    with fund.open("x", encoding="utf-8") as stream:
        stream.write(fund_details_text)
    with history.open("xb") as stream:
        stream.write(history_orders_workbook(orders))
    return fund, history
