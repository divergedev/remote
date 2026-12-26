# SPDX-License-Identifier: Apache-2.0
"""Pydantic v2 models matching contracts/remote-module-v1alpha1.openapi.yaml."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

CONTRACT_VERSION = "remote.module.v1alpha1"
DEFAULT_MIN_REMOTE_VERSION = "0.6.0"
MAX_BODY_BYTES = 64 * 1024
RESERVED_ROUTER_KEYS = frozenset({"pluginId", "path", "screen", "params"})

Tone = Literal["neutral", "good", "warn", "danger"]
ActionClass = Literal["approval", "emergency_stop", "operate"]
OpenCoreKind = Literal["run", "mission", "inbox", "ops"]
SlotState = Literal["queued", "running", "waiting_human", "paused", "failed", "succeeded"]


class Caller(BaseModel):
    model_config = ConfigDict(arbitrary_types_allowed=True)

    sub: str
    email: str = ""
    groups: list[str] = Field(default_factory=list)
    auth_time: datetime | None = None
    amr: list[str] = Field(default_factory=list)
    acr: str = ""
    channel: str = "WEB_INTERACTIVE"


class ClientInfo(BaseModel):
    model_config = ConfigDict(extra="forbid")

    remoteVersion: str = "0.6.0"
    platform: Literal["ios", "android", "web"] = "web"
    blockTypes: list[str] | None = None


class ManifestRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    client: ClientInfo = Field(default_factory=ClientInfo)


class ManifestTab(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    label: str
    screenId: str


class ManifestResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    contractVersion: str = CONTRACT_VERSION
    moduleId: str
    displayName: str
    description: str | None = None
    cellRegion: str
    ownerTeam: str
    supportUrl: str | None = None
    sunsetAt: str | None = None
    migrationMessage: str | None = None
    tab: ManifestTab | None = None
    slots: list[str] = Field(default_factory=list)
    allowedLinkOrigins: list[str] = Field(default_factory=list)


class SlotContext(BaseModel):
    model_config = ConfigDict(extra="forbid")

    cellRegion: str
    runId: str | None = None
    missionId: str | None = None
    repoPath: str | None = None
    branch: str | None = None
    state: SlotState | None = None


class SlotRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    slot: str
    context: SlotContext
    client: ClientInfo = Field(default_factory=ClientInfo)


class ScreenRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    screenId: str
    params: dict[str, str] = Field(default_factory=dict)
    client: ClientInfo = Field(default_factory=ClientInfo)

    @field_validator("params")
    @classmethod
    def _validate_params(cls, v: dict[str, str]) -> dict[str, str]:
        if len(v) > 16:
            raise ValueError("ScreenRequest.params exceeds maxProperties 16.")
        for k in v:
            if k in RESERVED_ROUTER_KEYS:
                raise ValueError(f"Reserved router key {k!r} is not allowed in params.")
        return v


class ActionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    actionId: str
    params: dict[str, str] = Field(default_factory=dict)
    inputs: dict[str, str] = Field(default_factory=dict)
    reason: str = ""
    expectedViewEtag: str
    displayedConfirmHash: str
    idempotencyKey: str
    correlationId: str | None = None
    sourceRunId: str | None = None
    sourceMissionId: str | None = None
    client: ClientInfo = Field(default_factory=ClientInfo)


class ActionResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    statusMessage: str
    tone: Tone = "good"
    refreshView: bool = False
    navigateTo: str | None = None


class ErrorBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str
    message: str
    fieldErrors: dict[str, str] | None = None
    minRemoteVersion: str | None = None


class FilterOption(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str
    value: str


class ChipGroupFilterControl(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: Literal["chip_group"] = "chip_group"
    name: str
    label: str
    value: str | None = None
    options: list[FilterOption]


class SelectFilterControl(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: Literal["select"] = "select"
    name: str
    label: str
    value: str | None = None
    options: list[FilterOption]


class TextFilterControl(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: Literal["text"] = "text"
    name: str
    label: str
    value: str | None = Field(default=None, max_length=128)
    placeholder: str | None = None


FilterControl = Annotated[
    ChipGroupFilterControl | SelectFilterControl | TextFilterControl,
    Field(discriminator="type"),
]


class OpenLinkTarget(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: Literal["open_link"] = "open_link"
    url: str


class NavigateTarget(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: Literal["navigate"] = "navigate"
    screenId: str
    params: dict[str, str] | None = None


class OpenCoreTarget(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: Literal["open_core"] = "open_core"
    kind: OpenCoreKind
    id: str | None = None
    cellId: str | None = None


class ActionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    label: str
    type: Literal["text", "number", "select"]
    required: bool = False
    defaultValue: str | None = None
    placeholder: str | None = None
    min: float | None = None
    max: float | None = None
    options: list[FilterOption] | None = None


class MutateTarget(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: Literal["mutate"] = "mutate"
    actionId: str
    actionClass: ActionClass = "operate"
    params: dict[str, str] = Field(default_factory=dict)
    confirm: Literal["slide", "slide_with_reason"] = "slide_with_reason"
    confirmTitle: str
    confirmSummary: str
    reasonPlaceholder: str | None = None
    requireFreshAuthMinutes: int | None = None
    requirePasskeyAmr: bool | None = None
    inputs: list[ActionInput] | None = Field(default=None, max_length=4)


NonMutateActionTarget = Annotated[
    OpenLinkTarget | NavigateTarget | OpenCoreTarget,
    Field(discriminator="type"),
]

ActionTarget = Annotated[
    OpenLinkTarget | NavigateTarget | OpenCoreTarget | MutateTarget,
    Field(discriminator="type"),
]


class ActionItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    label: str
    tone: Tone = "neutral"
    target: ActionTarget


class AlertBlock(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str | None = None
    type: Literal["alert"] = "alert"
    tone: Tone
    title: str
    body: str


class MetricItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str
    value: str
    delta: str | None = None
    tone: Tone | None = None


class MetricsBlock(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str | None = None
    type: Literal["metrics"] = "metrics"
    items: list[MetricItem] = Field(max_length=6)


class ChartPoint(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str
    value: float | None = None
    tone: Tone | None = None


class ChartBlock(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str | None = None
    type: Literal["chart"] = "chart"
    variant: Literal["sparkline", "bar"]
    heading: str | None = None
    unit: str | None = None
    unitPosition: Literal["prefix", "suffix"] | None = None
    baseline: Literal["zero", "auto"] | None = None
    points: list[ChartPoint] = Field(max_length=60)


class FilterBarBlock(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str | None = None
    type: Literal["filter_bar"] = "filter_bar"
    submitScreenId: str
    controls: list[FilterControl] = Field(max_length=4)


class KvPair(BaseModel):
    model_config = ConfigDict(extra="forbid")

    key: str
    value: str
    tone: Tone | None = None
    copyable: bool = False


KVItem = KvPair


class KVListBlock(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str | None = None
    type: Literal["kv_list"] = "kv_list"
    heading: str | None = None
    pairs: list[KvPair] = Field(max_length=20)


class ItemListRow(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    title: str
    subtitle: str | None = None
    badge: str | None = None
    tone: Tone | None = None
    onTap: NonMutateActionTarget | None = None


ListItem = ItemListRow


class ItemListBlock(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str | None = None
    type: Literal["item_list"] = "item_list"
    heading: str | None = None
    rows: list[ItemListRow] = Field(max_length=50)
    truncated: bool | None = None
    totalCount: int | None = None


class TableColumn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    key: str
    label: str
    align: Literal["left", "right"] | None = None


class TableRow(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    cells: dict[str, str]


class TableBlock(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str | None = None
    type: Literal["table"] = "table"
    heading: str | None = None
    columns: list[TableColumn] = Field(max_length=6)
    rows: list[TableRow] = Field(max_length=50)
    truncated: bool | None = None
    totalCount: int | None = None


class LogSnippetBlock(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str | None = None
    type: Literal["log_snippet"] = "log_snippet"
    heading: str | None = None
    lines: list[str] = Field(max_length=200)
    allowCopy: bool = False


class ActionsBlock(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str | None = None
    type: Literal["actions"] = "actions"
    actions: list[ActionItem] = Field(max_length=4)


ModuleBlock = Annotated[
    AlertBlock
    | MetricsBlock
    | ChartBlock
    | FilterBarBlock
    | KVListBlock
    | ItemListBlock
    | TableBlock
    | LogSnippetBlock
    | ActionsBlock,
    Field(discriminator="type"),
]


class ViewResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str
    subtitle: str | None = None
    generatedAt: str
    refreshAfterSeconds: int | None = None
    viewEtag: str | None = None
    empty: bool | None = None
    blocks: list[ModuleBlock] = Field(default_factory=list, max_length=20)
