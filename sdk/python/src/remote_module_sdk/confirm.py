# SPDX-License-Identifier: Apache-2.0
"""BiDi sanitization, confirm-hash golden vector, viewEtag, and action payload hash."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
from datetime import datetime, timedelta, timezone
from typing import Mapping

from .types import ActionRequest, Caller

EXTENDED_BIDI_CONTROL_RE = re.compile(
    r"[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]"
)
DEFAULT_VIEW_ETAG_TTL = timedelta(minutes=15)


class ViewVerificationError(Exception):
    def __init__(self, status_code: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message


def strip_bidi_and_control(value: str) -> str:
    return EXTENDED_BIDI_CONTROL_RE.sub("", value)


def compute_displayed_confirm_hash(
    action_id: str,
    confirm_title: str,
    confirm_summary: str,
    params: Mapping[str, str] | None = None,
) -> str:
    h = hashlib.sha256()

    def write_null(s: str) -> None:
        h.update(strip_bidi_and_control(s).encode("utf-8"))
        h.update(b"\x00")

    write_null("v1alpha1")
    write_null(action_id)
    write_null(confirm_title)
    write_null(confirm_summary)
    if params:
        for k in sorted(params.keys()):
            write_null(f"{k}={params[k]}")
    return h.hexdigest()


def _len_prefixed(s: str) -> bytes:
    raw = s.encode("utf-8")
    return f"{len(raw)}:".encode("ascii") + raw


def _len_prefixed_map(m: Mapping[str, str] | None) -> bytes:
    if not m:
        return b"0;"
    keys = sorted(m.keys())
    chunks = [f"{len(keys)};".encode("ascii")]
    for k in keys:
        chunks.append(_len_prefixed(k))
        chunks.append(_len_prefixed(m[k]))
    return b"".join(chunks)


def action_payload_hash(req: ActionRequest) -> str:
    """Length-prefixed canonical SHA-256 hash matching the Go SDK."""
    h = hashlib.sha256()
    h.update(_len_prefixed("v1alpha1"))
    h.update(_len_prefixed(req.actionId))
    h.update(_len_prefixed_map(req.params))
    h.update(_len_prefixed_map(req.inputs))
    h.update(_len_prefixed(req.reason))
    h.update(_len_prefixed(req.displayedConfirmHash))
    return h.hexdigest()


def _b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64url_decode(val: str) -> bytes:
    pad = "=" * ((4 - len(val) % 4) % 4)
    return base64.urlsafe_b64decode((val + pad).encode("ascii"))


def mint_view_etag(
    secret: bytes,
    caller: Caller,
    module_id: str,
    state_digest: str,
    actions: list[dict],
    now: datetime | None = None,
    ttl: timedelta = DEFAULT_VIEW_ETAG_TTL,
) -> str:
    if not secret:
        raise ValueError("viewEtag secret is required")
    ts = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    digests: dict[str, str] = {}
    for action in actions:
        target = action.get("target", action)
        aid = str(target["actionId"])
        digests[aid] = compute_displayed_confirm_hash(
            aid,
            str(target.get("confirmTitle", "")),
            str(target.get("confirmSummary", "")),
            target.get("params") or {},
        )
    claims = {
        "sub": caller.sub,
        "mid": module_id,
        "sd": state_digest,
        "cd": digests,
        "exp": int((ts + ttl).timestamp()),
    }
    encoded = _b64url_encode(json.dumps(claims, separators=(",", ":")).encode("utf-8"))
    sig = _b64url_encode(hmac.new(secret, encoded.encode("ascii"), hashlib.sha256).digest())
    return f"{encoded}.{sig}"


def verify_view_and_confirm(
    secret: bytes,
    caller: Caller,
    module_id: str,
    current_state_digest: str,
    req: ActionRequest,
    now: datetime | None = None,
) -> None:
    if not secret:
        raise ViewVerificationError(500, "INTERNAL", "View state secret not configured.")
    parts = req.expectedViewEtag.split(".")
    if len(parts) != 2 or not parts[0] or not parts[1]:
        raise ViewVerificationError(409, "VIEW_STALE", "Missing or malformed view state token.")
    want_sig = _b64url_encode(hmac.new(secret, parts[0].encode("ascii"), hashlib.sha256).digest())
    if not hmac.compare_digest(parts[1], want_sig):
        raise ViewVerificationError(409, "VIEW_STALE", "Invalid view state token.")
    try:
        claims = json.loads(_b64url_decode(parts[0]).decode("utf-8"))
    except Exception as exc:
        raise ViewVerificationError(409, "VIEW_STALE", "Invalid view state token payload.") from exc
    ts = int((now or datetime.now(timezone.utc)).astimezone(timezone.utc).timestamp())
    if (
        ts > int(claims.get("exp", 0))
        or claims.get("sub") != caller.sub
        or claims.get("mid") != module_id
        or claims.get("sd") != current_state_digest
    ):
        raise ViewVerificationError(409, "VIEW_STALE", "View state changed; refresh before submitting.")
    want_confirm = (claims.get("cd") or {}).get(req.actionId)
    if not want_confirm or not req.displayedConfirmHash or not hmac.compare_digest(
        req.displayedConfirmHash.lower(), want_confirm
    ):
        raise ViewVerificationError(
            409,
            "CONFIRM_MISMATCH",
            "Displayed confirmation does not match current server state.",
        )
