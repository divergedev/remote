# SPDX-License-Identifier: Apache-2.0
"""Web BFF HMAC proxy verification, native OIDC JWKS verification, and step-up policy."""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import os
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Mapping
from urllib.parse import urlparse

import httpx
import jwt
from cryptography.hazmat.primitives.asymmetric import rsa

from .confirm import strip_bidi_and_control
from .types import Caller, MAX_BODY_BYTES

HEADER_MODULE_ID = "x-remote-module-id"
HEADER_SUB = "x-remote-module-sub"
HEADER_EMAIL = "x-remote-module-email"
HEADER_GROUPS = "x-remote-module-groups"
HEADER_AUTH_TIME = "x-remote-module-auth-time"
HEADER_AMR = "x-remote-module-amr"
HEADER_CHANNEL = "x-remote-module-channel"
HEADER_TIMESTAMP = "x-remote-module-timestamp"
HEADER_SIGNATURE = "x-remote-module-signature"

DEFAULT_PROXY_MAX_SKEW = 60
DEFAULT_PASSKEY_AMRS = frozenset({"hwk", "fido", "passkey", "webauthn"})
DEFAULT_PASSKEY_ACRS = frozenset(
    {
        "urn:ietf:params:oauth:acr:phishing-resistant",
        "phr",
        "ngcmfa",
    }
)


class AuthError(Exception):
    def __init__(self, status_code: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message


@dataclass
class StepUpPolicy:
    passkey_amrs: frozenset[str] = field(default_factory=lambda: DEFAULT_PASSKEY_AMRS)
    passkey_acrs: frozenset[str] = field(default_factory=lambda: DEFAULT_PASSKEY_ACRS)


def _split_csv(raw: str) -> list[str]:
    return [part.strip() for part in raw.split(",") if part.strip()]


def sign_proxy_assertion(
    secret: str,
    module_id: str,
    sub: str,
    email: str = "",
    groups: str = "",
    auth_time: str = "",
    amr: str = "",
    channel: str = "",
    ts: str = "",
) -> str:
    h = hmac.new(secret.encode("utf-8"), digestmod=hashlib.sha256)
    for field_val in (module_id, sub, email, groups, auth_time, amr, channel, ts):
        encoded = field_val.encode("utf-8")
        h.update(f"{len(encoded)}:".encode("ascii"))
        h.update(encoded)
        h.update(b"\n")
    return h.hexdigest()


def verify_proxy_hmac_assertion(
    headers: Mapping[str, str],
    expected_module_id: str,
    secret: str,
    max_skew_seconds: int = DEFAULT_PROXY_MAX_SKEW,
    now: datetime | None = None,
) -> Caller:
    if not secret or not secret.strip():
        raise AuthError(401, "UNAUTHENTICATED", "Proxy HMAC secret is not configured.")
    if not expected_module_id or not expected_module_id.strip():
        raise AuthError(401, "UNAUTHENTICATED", "Expected module id is required.")
    low = {k.lower(): v for k, v in headers.items()}
    mod_id = low.get(HEADER_MODULE_ID, "").strip()
    sub = low.get(HEADER_SUB, "").strip()
    email = low.get(HEADER_EMAIL, "").strip()
    groups_raw = low.get(HEADER_GROUPS, "").strip()
    auth_time_raw = low.get(HEADER_AUTH_TIME, "").strip()
    amr_raw = low.get(HEADER_AMR, "").strip()
    channel = low.get(HEADER_CHANNEL, "").strip()
    ts_raw = low.get(HEADER_TIMESTAMP, "").strip()
    sig_raw = low.get(HEADER_SIGNATURE, "").strip()

    if not mod_id or not sub or not ts_raw or not sig_raw:
        raise AuthError(401, "UNAUTHENTICATED", "Missing proxy assertion headers.")
    if mod_id != expected_module_id:
        raise AuthError(401, "UNAUTHENTICATED", f"Module id mismatch: {mod_id!r}.")
    try:
        ts_unix = int(ts_raw)
    except ValueError as exc:
        raise AuthError(401, "UNAUTHENTICATED", "Invalid proxy timestamp.") from exc
    cur = int((now or datetime.now(timezone.utc)).astimezone(timezone.utc).timestamp())
    if abs(cur - ts_unix) > max_skew_seconds:
        raise AuthError(401, "UNAUTHENTICATED", "Proxy assertion expired.")

    want = sign_proxy_assertion(
        secret, mod_id, sub, email, groups_raw, auth_time_raw, amr_raw, channel, ts_raw
    )
    if not hmac.compare_digest(sig_raw.lower(), want):
        raise AuthError(401, "UNAUTHENTICATED", "Invalid proxy signature.")

    auth_time: datetime | None = None
    if auth_time_raw:
        try:
            at_unix = int(auth_time_raw)
            if at_unix > 0:
                auth_time = datetime.fromtimestamp(at_unix, tz=timezone.utc)
        except ValueError:
            auth_time = None

    return Caller(
        sub=sub,
        email=email,
        groups=_split_csv(groups_raw),
        auth_time=auth_time,
        amr=_split_csv(amr_raw),
        channel=channel or "WEB_INTERACTIVE",
    )


def require_step_up(
    caller: Caller,
    max_age_minutes: int = 15,
    require_passkey: bool = False,
    policy: StepUpPolicy | None = None,
    now: datetime | None = None,
) -> None:
    pol = policy or StepUpPolicy()
    if require_passkey:
        amr_hit = any(a.strip().lower() in pol.passkey_amrs for a in caller.amr)
        acr_hit = caller.acr.strip().lower() in pol.passkey_acrs
        if not (amr_hit or acr_hit):
            raise AuthError(
                403,
                "PASSKEY_REQUIRED",
                "Phishing-resistant passkey verification is required.",
            )
    if max_age_minutes > 0:
        ts = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
        if caller.auth_time is None:
            raise AuthError(403, "FRESH_AUTH_REQUIRED", "Recent re-authentication is required.")
        at = caller.auth_time.astimezone(timezone.utc)
        if at > ts + timedelta(seconds=60) or (ts - at) > timedelta(minutes=max_age_minutes):
            raise AuthError(403, "FRESH_AUTH_REQUIRED", "Recent re-authentication is required.")


def _validate_oidc_url(raw_url: str) -> str:
    cleaned = raw_url.strip().rstrip("/")
    parsed = urlparse(cleaned)
    if not parsed.hostname or parsed.username or parsed.password:
        raise ValueError(f"Invalid OIDC URL: {raw_url!r}")
    if parsed.scheme == "https":
        return cleaned
    if parsed.scheme == "http":
        host = parsed.hostname.lower()
        if os.getenv("REMOTE_ALLOW_LOOPBACK_OIDC") == "1" and host in {"127.0.0.1", "localhost", "::1"}:
            return cleaned
        raise ValueError(
            f"Insecure HTTP OIDC URL {raw_url!r} rejected "
            "(set REMOTE_ALLOW_LOOPBACK_OIDC=1 for loopback tests only)"
        )
    raise ValueError(f"Unsupported OIDC URL scheme: {parsed.scheme!r}")


class OIDCVerifier:
    """Verifies RS256/ES256 Bearer JWTs with cached JWKS rotation."""

    def __init__(
        self,
        issuer: str,
        mobile_client_id: str = "",
        resource_audience: str = "",
        jwks_url: str | None = None,
        min_refresh_gap_seconds: float = 5.0,
        http_client: httpx.AsyncClient | None = None,
    ) -> None:
        self.issuer = _validate_oidc_url(issuer)
        self.mobile_client_id = mobile_client_id.strip()
        self.resource_audience = resource_audience.strip()
        if not self.mobile_client_id and not self.resource_audience:
            raise ValueError("mobile_client_id or resource_audience is required")
        self._jwks_url = _validate_oidc_url(jwks_url) if jwks_url else None
        self._min_refresh_gap = min_refresh_gap_seconds
        self._http_client = http_client
        self._keys: dict[str, jwt.PyJWK] = {}
        self._last_refresh = 0.0
        self._refresh_lock = asyncio.Lock()

    async def _fetch_bounded_json(self, url: str) -> dict:
        _validate_oidc_url(url)
        client = self._http_client or httpx.AsyncClient(timeout=5.0, follow_redirects=False)
        owns = self._http_client is None
        try:
            async with client.stream(
                "GET",
                url,
                headers={"Accept": "application/json", "Accept-Encoding": "identity"},
                follow_redirects=False,
            ) as resp:
                resp.raise_for_status()
                if resp.headers.get("content-encoding", "").strip():
                    raise AuthError(401, "UNAUTHENTICATED", "OIDC discovery/JWKS Content-Encoding rejected.")
                cl_raw = resp.headers.get("content-length", "").strip()
                if cl_raw:
                    try:
                        if int(cl_raw) > MAX_BODY_BYTES:
                            raise AuthError(401, "UNAUTHENTICATED", "OIDC discovery/JWKS exceeds 64 KiB cap.")
                    except ValueError as exc:
                        raise AuthError(401, "UNAUTHENTICATED", "Invalid Content-Length on OIDC response.") from exc
                buf = bytearray()
                async for chunk in resp.aiter_bytes():
                    buf.extend(chunk)
                    if len(buf) > MAX_BODY_BYTES:
                        raise AuthError(401, "UNAUTHENTICATED", "OIDC discovery/JWKS exceeds 64 KiB cap.")
            return json.loads(bytes(buf))
        finally:
            if owns:
                await client.aclose()

    async def _refresh_jwks(self, force: bool = False) -> None:
        async with self._refresh_lock:
            if not force and self._keys:
                return
            now_m = time.monotonic()
            if self._last_refresh and (now_m - self._last_refresh) < self._min_refresh_gap:
                raise AuthError(401, "UNAUTHENTICATED", "JWKS refresh rate-limited.")
            self._last_refresh = now_m
            if not self._jwks_url:
                disc = await self._fetch_bounded_json(f"{self.issuer}/.well-known/openid-configuration")
                disc_iss = str(disc.get("issuer", "")).strip().rstrip("/")
                if not disc_iss or disc_iss != self.issuer:
                    raise AuthError(401, "UNAUTHENTICATED", "OIDC discovery issuer missing or mismatch.")
                self._jwks_url = _validate_oidc_url(str(disc["jwks_uri"]))
            doc = await self._fetch_bounded_json(self._jwks_url)
            parsed: dict[str, jwt.PyJWK] = {}
            for item in doc.get("keys", []):
                kid = str(item.get("kid") or "").strip()
                if not kid:
                    continue
                if item.get("use") and item.get("use") != "sig":
                    continue
                try:
                    jwk_obj = jwt.PyJWK.from_dict(item)
                    if isinstance(jwk_obj.key, rsa.RSAPublicKey) and jwk_obj.key.key_size < 2048:
                        continue
                    parsed[kid] = jwk_obj
                except Exception:
                    continue
            if not parsed:
                raise AuthError(401, "UNAUTHENTICATED", "JWKS contained no usable signing keys.")
            self._keys = parsed

    async def _lookup_key(self, kid: str) -> jwt.PyJWK:
        if kid in self._keys:
            return self._keys[kid]
        await self._refresh_jwks(force=True)
        if kid not in self._keys:
            raise AuthError(401, "UNAUTHENTICATED", f"Unknown JWK kid {kid!r}.")
        return self._keys[kid]

    async def verify_token(self, token: str) -> Caller:
        try:
            header = jwt.get_unverified_header(token)
        except jwt.PyJWTError as exc:
            raise AuthError(401, "UNAUTHENTICATED", "Malformed JWT.") from exc
        alg = header.get("alg", "")
        if alg not in {"RS256", "ES256"}:
            raise AuthError(401, "UNAUTHENTICATED", f"Unsupported JWT alg {alg!r}.")
        kid = str(header.get("kid", ""))
        jwk = await self._lookup_key(kid)
        allowed_auds = [a for a in (self.mobile_client_id, self.resource_audience) if a]
        try:
            claims = jwt.decode(
                token,
                key=jwk.key,
                algorithms=[alg],
                issuer=self.issuer,
                audience=allowed_auds,
                leeway=60,
                options={"require": ["exp", "sub", "iss", "aud"]},
            )
        except jwt.PyJWTError as exc:
            raise AuthError(401, "UNAUTHENTICATED", f"Invalid JWT: {exc}") from exc

        auth_time: datetime | None = None
        raw_at = claims.get("auth_time")
        if isinstance(raw_at, (int, float)) and not isinstance(raw_at, bool) and raw_at > 0:
            auth_time = datetime.fromtimestamp(int(raw_at), tz=timezone.utc)
        raw_amr = claims.get("amr")
        amr = [str(a).strip() for a in raw_amr if str(a).strip()] if isinstance(raw_amr, list) else []
        azp = str(claims.get("azp") or claims.get("client_id") or "").strip()
        channel = f"OIDC:{strip_bidi_and_control(azp)}" if azp else "MOBILE_INTERACTIVE"
        return Caller(
            sub=str(claims["sub"]).strip(),
            email=str(claims.get("email", "")).strip(),
            auth_time=auth_time,
            amr=amr,
            acr=str(claims.get("acr", "")).strip(),
            channel=channel,
        )
