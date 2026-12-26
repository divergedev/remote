# SPDX-License-Identifier: Apache-2.0
"""Pluggable IdempotencyStore implementations (Memory and Redis/Valkey)."""

from __future__ import annotations

import json
import logging
import os
import time
from dataclasses import dataclass
from typing import Any, Protocol

from .types import ActionResponse

logger = logging.getLogger(__name__)


@dataclass
class IdempotencyEntry:
    payload_hash: str
    response: ActionResponse


class IdempotencyStore(Protocol):
    async def get(self, key: str) -> IdempotencyEntry | None: ...

    async def set(self, key: str, entry: IdempotencyEntry, ttl_seconds: int) -> None: ...


class MemoryIdempotencyStore:
    """In-memory IdempotencyStore for dev and unit tests."""

    def __init__(self) -> None:
        self._entries: dict[str, tuple[IdempotencyEntry, float]] = {}
        self._warned = False

    async def get(self, key: str) -> IdempotencyEntry | None:
        rec = self._entries.get(key)
        if not rec:
            return None
        entry, expires_at = rec
        if expires_at and time.monotonic() > expires_at:
            self._entries.pop(key, None)
            return None
        return entry

    async def set(self, key: str, entry: IdempotencyEntry, ttl_seconds: int) -> None:
        if not self._warned:
            self._warned = True
            logger.warning(
                "remote_module_sdk: using in-memory IdempotencyStore; configure Redis/Postgres for multi-replica prod"
            )
        exp = time.monotonic() + ttl_seconds if ttl_seconds > 0 else 0.0
        self._entries[key] = (entry, exp)


class RedisIdempotencyStore:
    """Async Redis/Valkey IdempotencyStore wrapper."""

    def __init__(self, client: Any, prefix: str = "rm:idem:") -> None:
        self._client = client
        self._prefix = prefix

    @classmethod
    def from_env(cls, env_var: str = "REMOTE_MODULE_REDIS_URL") -> "RedisIdempotencyStore | MemoryIdempotencyStore":
        url = os.getenv(env_var, "").strip()
        if not url:
            return MemoryIdempotencyStore()
        try:
            import redis.asyncio as aioredis  # type: ignore[import-not-found]
        except ImportError as exc:
            raise RuntimeError(
                f"{env_var} is set but redis package is not installed; install redis>=5"
            ) from exc
        return cls(aioredis.from_url(url, decode_responses=True))

    async def get(self, key: str) -> IdempotencyEntry | None:
        raw = await self._client.get(self._prefix + key)
        if not raw:
            return None
        data = json.loads(raw)
        return IdempotencyEntry(
            payload_hash=str(data["payloadHash"]),
            response=ActionResponse.model_validate(data["response"]),
        )

    async def set(self, key: str, entry: IdempotencyEntry, ttl_seconds: int) -> None:
        payload = json.dumps(
            {"payloadHash": entry.payload_hash, "response": entry.response.model_dump(exclude_none=True)}
        )
        await self._client.setex(self._prefix + key, ttl_seconds, payload)
