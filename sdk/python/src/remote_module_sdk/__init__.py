# SPDX-License-Identifier: Apache-2.0
"""Apache-2.0 FastAPI SDK for remote.module.v1alpha1."""

from .app import ModuleApp, ValidationError
from .auth import (
    AuthError,
    OIDCVerifier,
    StepUpPolicy,
    require_step_up,
    sign_proxy_assertion,
    verify_proxy_hmac_assertion,
)
from .confirm import (
    ViewVerificationError,
    action_payload_hash,
    compute_displayed_confirm_hash,
    mint_view_etag,
    strip_bidi_and_control,
    verify_view_and_confirm,
)
from .idempotency import IdempotencyEntry, IdempotencyStore, MemoryIdempotencyStore, RedisIdempotencyStore
from .types import (
    ActionRequest,
    ActionResponse,
    CONTRACT_VERSION,
    Caller,
    ErrorBody,
    ManifestResponse,
    ScreenRequest,
    SlotContext,
    SlotRequest,
    ViewResponse,
)

__all__ = [
    "ActionRequest",
    "ActionResponse",
    "AuthError",
    "CONTRACT_VERSION",
    "Caller",
    "ErrorBody",
    "IdempotencyEntry",
    "IdempotencyStore",
    "ManifestResponse",
    "MemoryIdempotencyStore",
    "ModuleApp",
    "OIDCVerifier",
    "RedisIdempotencyStore",
    "ScreenRequest",
    "SlotContext",
    "SlotRequest",
    "StepUpPolicy",
    "ValidationError",
    "ViewResponse",
    "ViewVerificationError",
    "action_payload_hash",
    "compute_displayed_confirm_hash",
    "mint_view_etag",
    "require_step_up",
    "sign_proxy_assertion",
    "strip_bidi_and_control",
    "verify_proxy_hmac_assertion",
    "verify_view_and_confirm",
]
