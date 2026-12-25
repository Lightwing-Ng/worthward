"""
Browser write-request security helpers.

Code version: v0.5.0
- Changed: Guard Storage navigation before issuing a browser session.
- Added: Same-origin session-token endpoint so browser dialogs can confirm
  their write session before the user starts work.
"""

from __future__ import annotations

import hmac
import ipaddress
import re
import secrets
from urllib.parse import urlsplit

from flask import Request, jsonify, request, session


INVESTMENT_CSRF_SESSION_KEY = "_investment_csrf_token"
INVESTMENT_CSRF_HEADER = "X-CSRF-Token"
_CSRF_TOKEN_PATTERN = re.compile(r"^[A-Za-z0-9_-]{32,128}$")


def protect_settings_writes():
    """Apply the shared browser-write boundary before any Settings handler runs."""
    if request.endpoint == "project_storage_api":
        return protect_storage_request()
    if request.method == "POST" and request.path.startswith(("/settings/", "/api/settings/")):
        rejection = validate_local_browser_write_request(
            request, action_label="Settings changes", allow_form_token=True,
        )
        if rejection:
            return jsonify(success=False, error=rejection), 403
    return None


def get_or_create_investment_csrf_token() -> str:
    """Return the session-bound token used by browser investment writes."""
    current = str(session.get(INVESTMENT_CSRF_SESSION_KEY) or "")
    if _CSRF_TOKEN_PATTERN.fullmatch(current):
        return current
    token = secrets.token_urlsafe(32)
    session[INVESTMENT_CSRF_SESSION_KEY] = token
    return token


def investment_session_security_token():
    """Return this browser session's write token to a same-origin local page.

    The Flask secret is regenerated per process, so a page rendered before a
    server restart carries a token that the new process rejects. Dialogs call
    this before they accept work and again before they submit, which restores
    a valid session instead of failing after the user has chosen files.
    """
    fetch_site = str(request.headers.get("Sec-Fetch-Site") or "").strip().lower()
    host = _canonical_origin(request.host_url)
    if (
        (fetch_site and fetch_site != "same-origin")
        or host is None
        or not _is_local_application_hostname(host[1])
    ):
        response = jsonify(
            success=False,
            error="Session tokens are available only to same-origin local pages.",
        )
        response.status_code = 403
    else:
        response = jsonify(
            success=True,
            investment_csrf_token=get_or_create_investment_csrf_token(),
        )
    response.headers["Cache-Control"] = "no-store"
    return response


def _canonical_origin(value: str) -> tuple[str, str, int] | None:
    raw = str(value or "").strip()
    try:
        parsed = urlsplit(raw)
        port = parsed.port
    except ValueError:
        return None
    scheme = parsed.scheme.lower()
    hostname = str(parsed.hostname or "").lower()
    if (
        scheme not in {"http", "https"}
        or not hostname
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
        or parsed.path not in {"", "/"}
    ):
        return None
    if port is None:
        port = 443 if scheme == "https" else 80
    return scheme, hostname, port


def _is_local_application_hostname(hostname: str) -> bool:
    normalized = str(hostname or "").strip().lower().rstrip(".")
    if normalized == "localhost" or normalized.endswith(".localhost"):
        return True
    try:
        address = ipaddress.ip_address(normalized)
    except ValueError:
        return False
    return address.is_loopback or address.is_private or address.is_link_local


def protect_storage_request(*, navigation: bool = False):
    """Share the direct loopback boundary between Storage navigation and its JSON API."""
    if _storage_request_allowed(request, navigation=navigation):
        return None
    response = jsonify(error="Open Storage on this computer and reload the page.")
    response.headers["Cache-Control"] = "no-store"
    return response, 403


def _storage_request_allowed(browser_request: Request, *, navigation: bool = False) -> bool:
    expected = _canonical_origin(browser_request.host_url)
    if expected is None or any(
        name in browser_request.headers
        for name in ("Forwarded", "X-Forwarded-For", "X-Forwarded-Host", "X-Real-IP")
    ):
        return False
    try:
        if not ipaddress.ip_address(browser_request.remote_addr or "").is_loopback:
            return False
        if expected[1] != "localhost" and not ipaddress.ip_address(expected[1]).is_loopback:
            return False
    except ValueError:
        return False
    # Browsers can omit Origin on a GET. Validate it whenever supplied.
    if browser_request.method == "POST" or "Origin" in browser_request.headers:
        if _canonical_origin(browser_request.headers.get("Origin", "")) != expected:
            return False
    site = browser_request.headers.get("Sec-Fetch-Site", "").strip().lower()
    if navigation:
        # A direct address-bar visit can start a new session. The API always needs its token.
        return browser_request.method in {"GET", "HEAD"} and site in {"", "none", "same-origin"}
    return site in {"", "same-origin"} and _valid_session_token(browser_request)


def _valid_session_token(browser_request: Request, *, allow_form_token: bool = False) -> bool:
    expected_token = str(session.get(INVESTMENT_CSRF_SESSION_KEY) or "")
    supplied_token = str(browser_request.headers.get(INVESTMENT_CSRF_HEADER) or "")
    if allow_form_token and not supplied_token:
        supplied_token = str(browser_request.form.get("csrf_token") or "")
    return bool(
        _CSRF_TOKEN_PATTERN.fullmatch(expected_token)
        and _CSRF_TOKEN_PATTERN.fullmatch(supplied_token)
        and hmac.compare_digest(expected_token, supplied_token)
    )


def validate_local_browser_write_request(
    browser_request: Request,
    *,
    action_label: str = "Local changes",
    allow_form_token: bool = False,
) -> str | None:
    """Return a rejection unless origin and session CSRF proof are valid."""
    origin = _canonical_origin(browser_request.headers.get("Origin", ""))
    expected_origin = _canonical_origin(browser_request.host_url)
    if origin is None or expected_origin is None:
        return f"{action_label} require a valid same-origin browser request."
    if origin != expected_origin or not _is_local_application_hostname(origin[1]):
        return f"{action_label} reject cross-origin or non-local browser requests."

    fetch_site = str(browser_request.headers.get("Sec-Fetch-Site") or "").strip().lower()
    if fetch_site and fetch_site != "same-origin":
        return f"{action_label} reject cross-site browser requests."

    if not _valid_session_token(browser_request, allow_form_token=allow_form_token):
        return f"{action_label} require a valid session security token."
    return None


def validate_investment_browser_write_request(
    browser_request: Request,
) -> str | None:
    """Return a rejection message unless origin and session CSRF proof are valid."""
    return validate_local_browser_write_request(
        browser_request,
        action_label="Investment changes",
    )
