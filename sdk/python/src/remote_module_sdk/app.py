# SPDX-License-Identifier: Apache-2.0
"""FastAPI ModuleApp wiring /auth/config, /v1alpha1/manifest, auth, viewEtag, and idempotency."""

from __future__ import annotations

import logging
import re
from datetime import datetime, timezone
from typing import Awaitable, Callable

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from .auth import (
    AuthError,
    HEADER_SIGNATURE,
    OIDCVerifier,
    StepUpPolicy,
    require_step_up as _require_step_up,
    verify_proxy_hmac_assertion,
)
from .confirm import (
    ViewVerificationError,
    action_payload_hash,
    mint_view_etag as _mint_view_etag,
    verify_view_and_confirm as _verify_view_and_confirm,
)
from .idempotency import IdempotencyEntry, IdempotencyStore, MemoryIdempotencyStore
from .types import (
    ActionRequest,
    ActionResponse,
    CONTRACT_VERSION,
    Caller,
    DEFAULT_MIN_REMOTE_VERSION,
    ErrorBody,
    MAX_BODY_BYTES,
    ManifestRequest,
    ManifestResponse,
    ManifestTab,
)

logger = logging.getLogger(__name__)
MODULE_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
JSON_CT_RE = re.compile(r"^application/json(?:\s*;\s*charset=utf-8)?$", re.IGNORECASE)


class ValidationError(Exception):
    def __init__(self, field_errors: dict[str, str], message: str = "Please fix the highlighted fields.") -> None:
        super().__init__(message)
        self.field_errors = field_errors
        self.message = message


def _json_error(status_code: int, code: str, message: str, field_errors: dict[str, str] | None = None) -> JSONResponse:
    body = ErrorBody(code=code, message=message, fieldErrors=field_errors)
    return JSONResponse(
        status_code=status_code,
        content=body.model_dump(exclude_none=True),
        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"},
    )


def _build_idem_key(sub: str, action_id: str, clean_key: str) -> str:
    return f"{len(sub)}:{sub}|{len(action_id)}:{action_id}|{len(clean_key)}:{clean_key}"


class _V1Alpha1GuardMiddleware:
    """Pure ASGI middleware enforcing Content-Type, bounded 64 KiB body reads, and no-store headers."""

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        path: str = scope.get("path", "")
        method: str = scope.get("method", "").upper()
        add_security_headers = path == "/auth/config" or path.startswith("/v1alpha1/")

        async def _send_json_err(status_code: int, code: str, message: str) -> None:
            resp = _json_error(status_code, code, message)
            await resp(scope, receive, send)

        if path.startswith("/v1alpha1/") and method == "POST":
            raw_headers = scope.get("headers", [])
            hdrs = {k.lower(): v.decode("latin-1").strip() for k, v in raw_headers}
            ct = hdrs.get(b"content-type", "")
            if not JSON_CT_RE.match(ct):
                await _send_json_err(415, "INVALID_ARGUMENT", "Content-Type must be application/json.")
                return
            cl_values = [v.decode("latin-1").strip() for k, v in raw_headers if k.lower() == b"content-length"]
            if cl_values:
                if len(set(cl_values)) > 1:
                    await _send_json_err(400, "INVALID_ARGUMENT", "Conflicting Content-Length headers.")
                    return
                try:
                    cl_int = int(cl_values[0])
                except ValueError:
                    await _send_json_err(400, "INVALID_ARGUMENT", "Invalid Content-Length header.")
                    return
                if cl_int < 0:
                    await _send_json_err(400, "INVALID_ARGUMENT", "Invalid negative Content-Length header.")
                    return
                if cl_int > MAX_BODY_BYTES:
                    await _send_json_err(413, "INVALID_ARGUMENT", "Request body exceeds 64 KiB limit.")
                    return
            buf = bytearray()
            more = True
            while more:
                message = await receive()
                if message["type"] == "http.disconnect":
                    return
                chunk = message.get("body", b"")
                buf.extend(chunk)
                if len(buf) > MAX_BODY_BYTES:
                    await _send_json_err(413, "INVALID_ARGUMENT", "Request body exceeds 64 KiB limit.")
                    return
                more = bool(message.get("more_body", False))

            body_bytes = bytes(buf)
            delivered = False

            async def _replay_receive():
                nonlocal delivered
                if not delivered:
                    delivered = True
                    return {"type": "http.request", "body": body_bytes, "more_body": False}
                return await receive()

            inner_receive = _replay_receive
        else:
            inner_receive = receive

        if not add_security_headers:
            await self.app(scope, inner_receive, send)
            return

        async def _send_with_headers(message) -> None:
            if message["type"] == "http.response.start":
                raw_hdrs = [
                    (k, v)
                    for k, v in message.get("headers", [])
                    if k.lower() not in (b"cache-control", b"x-content-type-options")
                ]
                raw_hdrs.append((b"cache-control", b"no-store"))
                raw_hdrs.append((b"x-content-type-options", b"nosniff"))
                message = {**message, "headers": raw_hdrs}
            await send(message)

        await self.app(scope, inner_receive, _send_with_headers)


class ModuleApp:
    def __init__(
        self,
        app: FastAPI,
        *,
        module_id: str,
        display_name: str,
        cell_region: str,
        owner_team: str = "platform",
        description: str | None = None,
        support_url: str | None = None,
        sunset_at: str | None = None,
        migration_message: str | None = None,
        min_remote_version: str = DEFAULT_MIN_REMOTE_VERSION,
        issuer: str = "",
        mobile_client_id: str = "",
        resource_audience: str = "",
        redirect_uri: str = "",
        allowed_link_origins: list[str] | None = None,
        tab: ManifestTab | dict | None = None,
        slots: list[str] | None = None,
        hmac_key: str | bytes = "",
        oidc_verifier: OIDCVerifier | None = None,
        step_up_policy: StepUpPolicy | None = None,
        idempotency_store: IdempotencyStore | None = None,
    ) -> None:
        mid = module_id.strip()
        if not MODULE_ID_RE.match(mid):
            raise ValueError(f"Invalid module_id: {module_id!r}")
        region = cell_region.strip().lower()
        if not region or region == "default":
            raise ValueError("Explicit non-default cell_region is required")
        secret_str = hmac_key.decode("utf-8") if isinstance(hmac_key, bytes) else hmac_key
        if not secret_str.strip() and oidc_verifier is None:
            raise ValueError("hmac_key or oidc_verifier is required")

        self.module_id = mid
        self.display_name = display_name
        self.cell_region = region
        self.owner_team = owner_team
        self.description = description
        self.support_url = support_url
        self.sunset_at = sunset_at
        self.migration_message = migration_message
        self.min_remote_version = min_remote_version
        self.issuer = issuer
        self.mobile_client_id = mobile_client_id
        self.resource_audience = resource_audience
        self.redirect_uri = redirect_uri
        self.allowed_link_origins = list(allowed_link_origins or [])
        self.tab = ManifestTab.model_validate(tab) if isinstance(tab, dict) else tab
        self.slots = list(slots or [])
        self._hmac_secret = secret_str
        self._hmac_bytes = secret_str.encode("utf-8")
        self._oidc = oidc_verifier
        self._step_up_policy = step_up_policy or StepUpPolicy()
        self._idempotency: IdempotencyStore = idempotency_store or MemoryIdempotencyStore()

        app.add_middleware(_V1Alpha1GuardMiddleware)

        @app.exception_handler(AuthError)
        async def _auth_exc_handler(_req: Request, exc: AuthError) -> JSONResponse:
            return _json_error(exc.status_code, exc.code, exc.message)

        @app.exception_handler(ViewVerificationError)
        async def _view_exc_handler(_req: Request, exc: ViewVerificationError) -> JSONResponse:
            return _json_error(exc.status_code, exc.code, exc.message)

        @app.exception_handler(ValidationError)
        async def _val_exc_handler(_req: Request, exc: ValidationError) -> JSONResponse:
            return _json_error(422, "VALIDATION_ERROR", exc.message, exc.field_errors)

        @app.exception_handler(RequestValidationError)
        async def _req_val_exc_handler(_req: Request, exc: RequestValidationError) -> JSONResponse:
            first_msg = "Invalid request payload."
            errs = exc.errors()
            if errs and isinstance(errs[0], dict) and errs[0].get("msg"):
                first_msg = str(errs[0]["msg"])
            return _json_error(400, "INVALID_ARGUMENT", first_msg)

        @app.get("/auth/config")
        async def auth_config() -> dict:
            return {
                "plane": "module",
                "moduleId": self.module_id,
                "contractVersion": CONTRACT_VERSION,
                "minRemoteVersion": self.min_remote_version,
                "issuer": self.issuer,
                "mobileClientId": self.mobile_client_id,
                "resourceAudience": self.resource_audience,
                "redirectUri": self.redirect_uri,
                "responseMode": "query",
                "scopes": ["openid", "profile", "email", "offline_access"],
                "cellRegion": self.cell_region,
                "displayName": self.display_name,
                "ownerTeam": self.owner_team,
                "supportUrl": self.support_url or "",
                "sunsetAt": self.sunset_at or "",
                "migrationMessage": self.migration_message or "",
            }

        @app.post("/v1alpha1/manifest")
        async def manifest(_req: ManifestRequest, request: Request) -> JSONResponse:
            await self.auth(request)
            payload = ManifestResponse(
                contractVersion=CONTRACT_VERSION,
                moduleId=self.module_id,
                displayName=self.display_name,
                description=self.description,
                cellRegion=self.cell_region,
                ownerTeam=self.owner_team,
                supportUrl=self.support_url,
                sunsetAt=self.sunset_at,
                migrationMessage=self.migration_message,
                tab=self.tab,
                slots=self.slots,
                allowedLinkOrigins=self.allowed_link_origins,
            )
            return JSONResponse(status_code=200, content=payload.model_dump(exclude_none=True))

    def now_rfc3339(self) -> str:
        return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    async def auth(self, request: Request) -> Caller:
        if request.headers.get(HEADER_SIGNATURE):
            return verify_proxy_hmac_assertion(
                request.headers, self.module_id, self._hmac_secret
            )
        authz = request.headers.get("authorization", "").strip()
        if authz.lower().startswith("bearer "):
            if self._oidc is None:
                raise AuthError(401, "UNAUTHENTICATED", "OIDC Bearer verification not configured.")
            return await self._oidc.verify_token(authz[7:].strip())
        raise AuthError(401, "UNAUTHENTICATED", "Authentication required.")

    def require_step_up(self, caller: Caller, *, max_age_minutes: int = 15, require_passkey: bool = False) -> None:
        _require_step_up(
            caller,
            max_age_minutes=max_age_minutes,
            require_passkey=require_passkey,
            policy=self._step_up_policy,
        )

    def mint_view_etag(self, *, caller: Caller, state_digest: str, actions: list[dict]) -> str:
        return _mint_view_etag(self._hmac_bytes, caller, self.module_id, state_digest, actions)

    def verify_view_and_confirm(self, req: ActionRequest, caller: Caller, *, state_digest: str) -> None:
        _verify_view_and_confirm(self._hmac_bytes, caller, self.module_id, state_digest, req)

    async def check_idempotent(self, req: ActionRequest, caller: Caller) -> JSONResponse | None:
        """Return cached 200 / 409 conflict for already-committed keys before viewEtag check."""
        clean_key = req.idempotencyKey.strip()
        if not clean_key:
            return _json_error(400, "INVALID_ARGUMENT", "idempotencyKey is required.")
        idem_key = _build_idem_key(caller.sub, req.actionId, clean_key)
        p_hash = action_payload_hash(req)
        try:
            existing = await self._idempotency.get(idem_key)
        except Exception as exc:
            logger.warning("remote_module_sdk: idempotency get failed: %s", exc)
            return _json_error(503, "INTERNAL", "Idempotency store unavailable; retry shortly.")
        if existing is None:
            return None
        if existing.payload_hash != p_hash:
            return _json_error(
                409,
                "IDEMPOTENCY_KEY_CONFLICT",
                "Idempotency key reused with a different payload.",
            )
        return JSONResponse(status_code=200, content=existing.response.model_dump(exclude_none=True))

    async def run_idempotent(
        self,
        req: ActionRequest,
        caller: Caller,
        fn: Callable[[], Awaitable[ActionResponse | dict]],
        ttl_seconds: int = 86400,
    ) -> JSONResponse:
        clean_key = req.idempotencyKey.strip()
        if not clean_key:
            return _json_error(400, "INVALID_ARGUMENT", "idempotencyKey is required.")
        idem_key = _build_idem_key(caller.sub, req.actionId, clean_key)
        p_hash = action_payload_hash(req)
        try:
            existing = await self._idempotency.get(idem_key)
        except Exception as exc:
            logger.warning("remote_module_sdk: idempotency get failed: %s", exc)
            return _json_error(503, "INTERNAL", "Idempotency store unavailable; retry shortly.")
        if existing is not None:
            if existing.payload_hash != p_hash:
                return _json_error(
                    409,
                    "IDEMPOTENCY_KEY_CONFLICT",
                    "Idempotency key reused with a different payload.",
                )
            return JSONResponse(status_code=200, content=existing.response.model_dump(exclude_none=True))

        result = await fn()
        resp = ActionResponse.model_validate(result) if isinstance(result, dict) else result
        try:
            await self._idempotency.set(
                idem_key, IdempotencyEntry(payload_hash=p_hash, response=resp), ttl_seconds
            )
        except Exception as exc:
            logger.warning("remote_module_sdk: idempotency set failed: %s", exc)
        return JSONResponse(status_code=200, content=resp.model_dump(exclude_none=True))
