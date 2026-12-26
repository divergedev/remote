# SPDX-License-Identifier: Apache-2.0
from __future__ import annotations

import base64
import json
import time

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from remote_module_sdk import (
    ActionRequest,
    ActionResponse,
    Caller,
    ItemListBlock,
    KVListBlock,
    ModuleApp,
    OIDCVerifier,
    ScreenRequest,
    SlotContext,
    TableBlock,
    ValidationError,
    ViewResponse,
    action_payload_hash,
    compute_displayed_confirm_hash,
    sign_proxy_assertion,
)
from remote_module_sdk.confirm import DEFAULT_VIEW_ETAG_TTL
from datetime import timedelta
from pydantic import ValidationError as PydanticValidationError

GOLDEN_HASH = "ffb2bfebb3b5f79b2f800be1de5293e93c9dfa2185aea67f0233319ee64c249e"


def test_golden_confirm_hash_and_bidi() -> None:
    got = compute_displayed_confirm_hash(
        "freeze_budget",
        "Freeze task budget?",
        "Halts further spend for run wf-1.",
        {"b": "2", "a": "1"},
    )
    assert got == GOLDEN_HASH
    bidi = compute_displayed_confirm_hash(
        "freeze_budget",
        "Freeze\u202e task budget?",
        "Halts further spend for run wf-1.\u200f\u061c",
        {"a": "1", "b": "2"},
    )
    assert bidi == GOLDEN_HASH


def test_action_payload_hash_no_collision() -> None:
    r1 = ActionRequest(
        actionId="act",
        params={"a": "1\x1f2"},
        inputs={"b": "3"},
        expectedViewEtag="e",
        displayedConfirmHash="h",
        idempotencyKey="k",
    )
    r2 = ActionRequest(
        actionId="act",
        params={"a": "1"},
        inputs={"2": "", "b": "3"},
        expectedViewEtag="e",
        displayedConfirmHash="h",
        idempotencyKey="k",
    )
    assert action_payload_hash(r1) != action_payload_hash(r2)


class _FailingStore:
    async def get(self, key: str):
        raise RuntimeError("redis down")

    async def set(self, key: str, entry, ttl_seconds: int) -> None:
        return None


def _signed_headers(secret: str, module_id: str, sub: str, amr: str = "hwk", age_sec: int = 60) -> dict[str, str]:
    now = int(time.time())
    ts = str(now)
    at = str(now - age_sec)
    sig = sign_proxy_assertion(secret, module_id, sub, f"{sub}@example.com", "", at, amr, "WEB_INTERACTIVE", ts)
    return {
        "Content-Type": "application/json",
        "X-Remote-Module-Id": module_id,
        "X-Remote-Module-Sub": sub,
        "X-Remote-Module-Email": f"{sub}@example.com",
        "X-Remote-Module-Auth-Time": at,
        "X-Remote-Module-Amr": amr,
        "X-Remote-Module-Channel": "WEB_INTERACTIVE",
        "X-Remote-Module-Timestamp": ts,
        "X-Remote-Module-Signature": sig,
    }


def test_module_app_full_lifecycle() -> None:
    secret = "py-hmac-secret-123"
    app = FastAPI()
    sdk = ModuleApp(
        app,
        module_id="py-demo",
        display_name="Py Demo",
        cell_region="us",
        hmac_key=secret,
    )
    calls = 0

    @app.post("/v1alpha1/screen")
    async def screen(caller: Caller = Depends(sdk.auth)) -> dict:
        action = {
            "id": "freeze",
            "label": "Freeze",
            "target": {
                "type": "mutate",
                "actionId": "freeze",
                "confirmTitle": "Freeze?",
                "confirmSummary": "Halts spend",
                "params": {"id": "1"},
            },
        }
        return {
            "title": "Py Demo",
            "generatedAt": sdk.now_rfc3339(),
            "viewEtag": sdk.mint_view_etag(caller=caller, state_digest="active:1", actions=[action]),
            "blocks": [],
        }

    @app.post("/v1alpha1/action")
    async def action(req: ActionRequest, caller: Caller = Depends(sdk.auth)):
        nonlocal calls
        sdk.require_step_up(caller, max_age_minutes=15, require_passkey=True)
        sdk.verify_view_and_confirm(req, caller, state_digest="active:1")
        if not req.reason.strip():
            raise ValidationError({"reason": "Required."})

        async def _exec() -> ActionResponse:
            nonlocal calls
            calls += 1
            return ActionResponse(statusMessage="Frozen", tone="warn", refreshView=True)

        return await sdk.run_idempotent(req, caller, _exec)

    client = TestClient(app)

    # 415 non-JSON
    assert client.post("/v1alpha1/manifest", content="{}", headers={"Content-Type": "text/plain"}).status_code == 415
    # 413 > 64 KiB
    assert client.post("/v1alpha1/manifest", content=" " * (70 * 1024), headers={"Content-Type": "application/json"}).status_code == 413
    # 401 unauthenticated
    assert client.post("/v1alpha1/manifest", json={"client": {}}).status_code == 401

    hdrs = _signed_headers(secret, "py-demo", "alice", amr="hwk")
    m = client.post("/v1alpha1/manifest", json={"client": {}}, headers=hdrs)
    assert m.status_code == 200 and m.json()["contractVersion"] == "remote.module.v1alpha1"
    assert m.headers["cache-control"] == "no-store"

    scr = client.post("/v1alpha1/screen", json={}, headers=hdrs)
    etag = scr.json()["viewEtag"]
    ch = compute_displayed_confirm_hash("freeze", "Freeze?", "Halts spend", {"id": "1"})

    # 403 missing passkey (swk rejected)
    r_swk = client.post(
        "/v1alpha1/action",
        json={"actionId": "freeze", "params": {"id": "1"}, "reason": "loop", "expectedViewEtag": etag, "displayedConfirmHash": ch, "idempotencyKey": "k1"},
        headers=_signed_headers(secret, "py-demo", "alice", amr="swk"),
    )
    assert r_swk.status_code == 403 and r_swk.json()["code"] == "PASSKEY_REQUIRED"

    # 409 confirm mismatch
    r_bad_ch = client.post(
        "/v1alpha1/action",
        json={"actionId": "freeze", "params": {"id": "1"}, "reason": "loop", "expectedViewEtag": etag, "displayedConfirmHash": "0" * 64, "idempotencyKey": "k1"},
        headers=hdrs,
    )
    assert r_bad_ch.status_code == 409 and r_bad_ch.json()["code"] == "CONFIRM_MISMATCH"

    # 422 validation error does not consume idempotency key
    r_422 = client.post(
        "/v1alpha1/action",
        json={"actionId": "freeze", "params": {"id": "1"}, "reason": "", "expectedViewEtag": etag, "displayedConfirmHash": ch, "idempotencyKey": "k1"},
        headers=hdrs,
    )
    assert r_422.status_code == 422 and r_422.json()["fieldErrors"]["reason"] == "Required."

    # 200 execute + replay + 409 conflict
    payload = {"actionId": "freeze", "params": {"id": "1"}, "reason": "loop", "expectedViewEtag": etag, "displayedConfirmHash": ch, "idempotencyKey": "k1"}
    r_ok = client.post("/v1alpha1/action", json=payload, headers=hdrs)
    assert r_ok.status_code == 200 and calls == 1
    r_rep = client.post("/v1alpha1/action", json=payload, headers=hdrs)
    assert r_rep.status_code == 200 and calls == 1
    r_conf = client.post("/v1alpha1/action", json={**payload, "reason": "other"}, headers=hdrs)
    assert r_conf.status_code == 409 and r_conf.json()["code"] == "IDEMPOTENCY_KEY_CONFLICT"

    # 503 when idempotency store get fails
    app2 = FastAPI()
    sdk2 = ModuleApp(app2, module_id="py-demo2", display_name="Py Demo 2", cell_region="us", hmac_key=secret, idempotency_store=_FailingStore())

    @app2.post("/v1alpha1/action")
    async def act2(req: ActionRequest, caller: Caller = Depends(sdk2.auth)):
        return await sdk2.run_idempotent(req, caller, lambda: None)  # type: ignore[arg-type, return-value]

    r_503 = TestClient(app2).post("/v1alpha1/action", json=payload, headers=_signed_headers(secret, "py-demo2", "alice"))
    assert r_503.status_code == 503


async def test_oidc_verifier_loopback_guard_and_rotation(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("REMOTE_ALLOW_LOOPBACK_OIDC", "1")
    with pytest.raises(ValueError):
        OIDCVerifier(issuer="http://evil.example.com", mobile_client_id="c1")
    monkeypatch.delenv("REMOTE_ALLOW_LOOPBACK_OIDC", raising=False)
    with pytest.raises(ValueError):
        OIDCVerifier(issuer="http://127.0.0.1:9000", mobile_client_id="c1")

    monkeypatch.setenv("REMOTE_ALLOW_LOOPBACK_OIDC", "1")
    k1 = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    k2 = rsa.generate_private_key(public_exponent=65537, key_size=2048)

    def _pub_jwk(priv, kid: str) -> dict:
        nums = priv.public_key().public_numbers()
        n = nums.n.to_bytes((nums.n.bit_length() + 7) // 8, "big")
        e = nums.e.to_bytes((nums.e.bit_length() + 7) // 8, "big")
        return {
            "kty": "RSA",
            "kid": kid,
            "use": "sig",
            "alg": "RS256",
            "n": base64.urlsafe_b64encode(n).rstrip(b"=").decode("ascii"),
            "e": base64.urlsafe_b64encode(e).rstrip(b"=").decode("ascii"),
        }

    state = {"keys": [_pub_jwk(k1, "k1")]}

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/.well-known/openid-configuration":
            return httpx.Response(200, json={"issuer": "http://127.0.0.1:9123", "jwks_uri": "http://127.0.0.1:9123/jwks"})
        return httpx.Response(200, json={"keys": state["keys"]})

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    v = OIDCVerifier(issuer="http://127.0.0.1:9123", mobile_client_id="m1", min_refresh_gap_seconds=0.0, http_client=client)
    now = int(time.time())
    t1 = jwt.encode({"iss": "http://127.0.0.1:9123", "aud": "m1", "sub": "alice", "exp": now + 300, "auth_time": now - 10, "amr": ["hwk"]}, k1, algorithm="RS256", headers={"kid": "k1"})
    c1 = await v.verify_token(t1)
    assert c1.sub == "alice" and c1.auth_time is not None

    state["keys"] = [_pub_jwk(k2, "k2")]
    t2 = jwt.encode({"iss": "http://127.0.0.1:9123", "aud": "m1", "sub": "bob", "exp": now + 300, "acr": "phr"}, k2, algorithm="RS256", headers={"kid": "k2"})
    c2 = await v.verify_token(t2)
    assert c2.sub == "bob" and c2.auth_time is None and c2.acr == "phr"

    # auth_time as bool must be ignored (fail closed).
    t_bool = jwt.encode({"iss": "http://127.0.0.1:9123", "aud": "m1", "sub": "eve", "exp": now + 300, "auth_time": True}, k2, algorithm="RS256", headers={"kid": "k2"})
    c_bool = await v.verify_token(t_bool)
    assert c_bool.auth_time is None
    await client.aclose()

    # Empty discovery issuer must fail closed.
    def empty_iss_handler(req: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"issuer": "", "jwks_uri": "http://127.0.0.1:9124/jwks"})

    client_bad = httpx.AsyncClient(transport=httpx.MockTransport(empty_iss_handler))
    v_bad = OIDCVerifier(issuer="http://127.0.0.1:9124", mobile_client_id="m1", min_refresh_gap_seconds=0.0, http_client=client_bad)
    with pytest.raises(Exception):
        await v_bad._refresh_jwks(force=True)
    await client_bad.aclose()

    # Oversized OIDC response (>64 KiB) must fail closed during streaming.
    def big_handler(req: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=b"x" * (70 * 1024))

    client_big = httpx.AsyncClient(transport=httpx.MockTransport(big_handler))
    v_big = OIDCVerifier(issuer="http://127.0.0.1:9125", mobile_client_id="m1", min_refresh_gap_seconds=0.0, http_client=client_big)
    with pytest.raises(Exception):
        await v_big._refresh_jwks(force=True)
    await client_big.aclose()

    # 1024-bit RSA JWK must be rejected (fail closed < 2048 bits).
    k_weak = rsa.generate_private_key(public_exponent=65537, key_size=1024)

    def weak_jwks_handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/.well-known/openid-configuration":
            return httpx.Response(200, json={"issuer": "http://127.0.0.1:9126", "jwks_uri": "http://127.0.0.1:9126/jwks"})
        return httpx.Response(200, json={"keys": [_pub_jwk(k_weak, "weak-1")]})

    client_weak = httpx.AsyncClient(transport=httpx.MockTransport(weak_jwks_handler))
    v_weak = OIDCVerifier(issuer="http://127.0.0.1:9126", mobile_client_id="m1", min_refresh_gap_seconds=0.0, http_client=client_weak)
    with pytest.raises(Exception):
        await v_weak._refresh_jwks(force=True)
    await client_weak.aclose()

    # Custom client with follow_redirects=True must still reject 302 redirects on discovery/JWKS.
    def redir_handler(req: httpx.Request) -> httpx.Response:
        return httpx.Response(302, headers={"Location": "http://127.0.0.1:9127/other"})

    client_redir = httpx.AsyncClient(transport=httpx.MockTransport(redir_handler), follow_redirects=True)
    v_redir = OIDCVerifier(issuer="http://127.0.0.1:9127", mobile_client_id="m1", min_refresh_gap_seconds=0.0, http_client=client_redir)
    with pytest.raises(Exception):
        await v_redir._refresh_jwks(force=True)
    await client_redir.aclose()


def test_stage21_schema_parity_and_validation() -> None:
    assert DEFAULT_VIEW_ETAG_TTL == timedelta(minutes=15)

    # Valid blocks match OpenAPI wire contract.
    view = ViewResponse.model_validate({
        "title": "Parity View",
        "generatedAt": "2026-12-26T12:00:00Z",
        "blocks": [
            {"type": "kv_list", "pairs": [{"key": "k", "value": "v"}]},
            {"type": "item_list", "rows": [{"id": "r1", "title": "Row 1", "onTap": {"type": "navigate", "screenId": "detail"}}]},
            {"type": "table", "columns": [{"key": "c1", "label": "Col 1"}], "rows": [{"id": "t1", "cells": {"c1": "val"}}]},
        ],
    })
    assert isinstance(view.blocks[0], KVListBlock)
    assert isinstance(view.blocks[1], ItemListBlock)
    assert isinstance(view.blocks[2], TableBlock)

    # mutate target is forbidden on ItemListRow.onTap.
    with pytest.raises(PydanticValidationError):
        ItemListBlock.model_validate({
            "type": "item_list",
            "rows": [{
                "id": "r1",
                "title": "Bad",
                "onTap": {"type": "mutate", "actionId": "x", "confirmTitle": "X", "confirmSummary": "X"},
            }],
        })

    # SlotContext.state enum matches OpenAPI.
    assert SlotContext(cellRegion="us", state="waiting_human").state == "waiting_human"
    assert SlotContext(cellRegion="us", state="queued").state == "queued"
    with pytest.raises(PydanticValidationError):
        SlotContext(cellRegion="us", state="aborted")  # type: ignore[arg-type]

    # ScreenRequest params <= 16 and reserved keys rejected.
    with pytest.raises(PydanticValidationError):
        ScreenRequest(screenId="overview", params={f"k{i}": "v" for i in range(17)})
    with pytest.raises(PydanticValidationError):
        ScreenRequest(screenId="overview", params={"pluginId": "evil"})

    # FastAPI returns 400 INVALID_ARGUMENT on Pydantic schema errors and 413 on chunked >64 KiB body.
    app = FastAPI()
    sdk = ModuleApp(app, module_id="s21-py", display_name="S21", cell_region="us", hmac_key="s21-secret")

    @app.post("/v1alpha1/screen")
    async def scr(req: ScreenRequest, caller: Caller = Depends(sdk.auth)) -> dict:
        return {"title": "OK", "generatedAt": sdk.now_rfc3339(), "blocks": []}

    c = TestClient(app)
    hdrs = _signed_headers("s21-secret", "s21-py", "alice")
    r_bad = c.post("/v1alpha1/screen", json={"screenId": "overview", "params": {"pluginId": "bad"}}, headers=hdrs)
    assert r_bad.status_code == 400 and r_bad.json()["code"] == "INVALID_ARGUMENT"

    # Chunked >64 KiB payload without Content-Length returns 413.
    def _sync_gen():
        for _ in range(10):
            yield b"a" * 8192

    r_big = c.post("/v1alpha1/screen", content=_sync_gen(), headers=hdrs)
    assert r_big.status_code == 413
