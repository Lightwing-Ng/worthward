"""Serialize yfinance calls that capture process-wide diagnostics.

Code version: v1.0.0
"""

from contextlib import contextmanager, redirect_stderr, redirect_stdout
from dataclasses import dataclass, field
from io import StringIO
import logging
from threading import RLock


_CAPTURE_LOCK = RLock()
_YFINANCE_LOGGER = logging.getLogger("yfinance")


@dataclass
class YfinanceDiagnostics:
    stderr: StringIO = field(default_factory=StringIO)
    stdout: StringIO = field(default_factory=StringIO)
    logs: StringIO = field(default_factory=StringIO)


@contextmanager
def capture_yfinance_diagnostics(*, quiet_logs: bool = False):
    """Capture one request while guarding stream and logger changes with one lock."""
    diagnostics = YfinanceDiagnostics()
    handler = logging.StreamHandler(diagnostics.logs)
    handler.setLevel(logging.ERROR)
    with _CAPTURE_LOCK:
        previous_propagate = _YFINANCE_LOGGER.propagate
        _YFINANCE_LOGGER.addHandler(handler)
        if quiet_logs:
            _YFINANCE_LOGGER.propagate = False
        try:
            with redirect_stderr(diagnostics.stderr), redirect_stdout(diagnostics.stdout):
                yield diagnostics
        finally:
            _YFINANCE_LOGGER.propagate = previous_propagate
            _YFINANCE_LOGGER.removeHandler(handler)
            handler.close()
