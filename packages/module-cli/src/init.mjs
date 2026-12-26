// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs';
import path from 'node:path';

const MODULE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export function scaffoldModule({ dir, lang = 'go', id = 'my-module', region = 'us' }) {
  if (!MODULE_ID_RE.test(id)) {
    throw new Error(`Invalid module id "${id}" (expected ^[a-z0-9][a-z0-9_-]{0,63}$).`);
  }
  const absDir = path.resolve(dir);
  fs.mkdirSync(absDir, { recursive: true });

  if (lang === 'go') {
    fs.writeFileSync(
      path.join(absDir, 'go.mod'),
      `module example.com/${id}\n\ngo 1.24\n\nrequire github.com/divergedev/remote/sdk/go v0.1.0\n\n// Before the SDK tag is published, add a local replace directive:\n// replace github.com/divergedev/remote/sdk/go => /path/to/remote/sdk/go\n`,
    );
    fs.writeFileSync(
      path.join(absDir, 'main.go'),
      `// SPDX-License-Identifier: Apache-2.0
package main

import (
\t"context"
\t"log"
\t"net/http"
\t"os"
\t"strings"
\t"time"

\trm "github.com/divergedev/remote/sdk/go"
)

func main() {
\taddr := envOr("ADDR", ":8080")
\thmacSecret := envOr("MODULE_HMAC_SECRET", "dev-hmac-secret-change-me")
\tregion := envOr("MODULE_CELL_REGION", "${region}")
\tvar app *rm.ModuleApp
\tvar err error

\tapp, err = rm.NewModuleApp(rm.Config{
\t\tModuleID:    "${id}",
\t\tDisplayName: "${id}",
\t\tCellRegion:  region,
\t\tOwnerTeam:   "platform",
\t\tHMACSecret:  hmacSecret,
\t\tSlots:       []string{"run_detail_links"},
\t\tTab:         &rm.ManifestTab{ID: "${id}", Label: "${id}", ScreenID: "overview"},
\t\tOnSlot: func(_ context.Context, caller rm.Caller, req rm.SlotRequest) (rm.ViewResponse, error) {
\t\t\treturn buildView(app, caller, req.Context.RunID), nil
\t\t},
\t\tOnScreen: func(_ context.Context, caller rm.Caller, req rm.ScreenRequest) (rm.ViewResponse, error) {
\t\t\tif req.ScreenID != "overview" {
\t\t\t\treturn rm.ViewResponse{}, &rm.HTTPError{Status: http.StatusNotFound, Body: rm.ErrorBody{Code: "NOT_FOUND", Message: "Unknown screenId."}}
\t\t\t}
\t\t\treturn buildView(app, caller, req.Params["runId"]), nil
\t\t},
\t\tOnAction: func(ctx context.Context, caller rm.Caller, req rm.ActionRequest) (rm.ActionResponse, error) {
\t\t\tif st, eb := app.RequireStepUp(caller, 15, req.ActionID == "freeze"); eb != nil {
\t\t\t\treturn rm.ActionResponse{}, &rm.HTTPError{Status: st, Body: *eb}
\t\t\t}
\t\t\tif cached, found, st, eb := app.CheckIdempotent(ctx, caller, req); eb != nil {
\t\t\t\treturn rm.ActionResponse{}, &rm.HTTPError{Status: st, Body: *eb}
\t\t\t} else if found {
\t\t\t\treturn cached, nil
\t\t\t}
\t\t\tif st, eb := app.VerifyViewAndConfirm(caller, "active:v1", req); eb != nil {
\t\t\t\treturn rm.ActionResponse{}, &rm.HTTPError{Status: st, Body: *eb}
\t\t\t}
\t\t\tif strings.TrimSpace(req.Reason) == "" {
\t\t\t\treturn rm.ActionResponse{}, &rm.ValidationError{Message: "Reason is required.", FieldErrors: map[string]string{"reason": "Required."}}
\t\t\t}
\t\t\tresp, st, eb := app.RunIdempotent(ctx, caller, req, 24*time.Hour, func() (rm.ActionResponse, error) {
\t\t\t\treturn rm.ActionResponse{StatusMessage: "Completed " + req.ActionID, Tone: "good", RefreshView: true}, nil
\t\t\t})
\t\t\tif eb != nil {
\t\t\t\treturn rm.ActionResponse{}, &rm.HTTPError{Status: st, Body: *eb}
\t\t\t}
\t\t\treturn resp, nil
\t\t},
\t})
\tif err != nil {
\t\tlog.Fatal(err)
\t}
\tlog.Printf("listening on %s", addr)
\tlog.Fatal(http.ListenAndServe(addr, app.Handler()))
}

func buildView(app *rm.ModuleApp, caller rm.Caller, runID string) rm.ViewResponse {
\tif runID == "" {
\t\trunID = "default"
\t}
\tetag, _ := app.MintViewETag(caller, "active:v1", []rm.ActionDigestInput{
\t\t{ActionID: "freeze", ConfirmTitle: "Freeze item?", ConfirmSummary: "Freezes " + runID, Params: map[string]string{"runId": runID}},
\t})
\treturn rm.ViewResponse{
\t\tTitle:       "${id}",
\t\tGeneratedAt: app.Now().Format(time.RFC3339),
\t\tViewETag:    etag,
\t\tBlocks: []any{
\t\t\trm.MetricsBlock{Type: "metrics", Items: []rm.MetricItem{{Label: "Status", Value: "Active", Tone: "good"}}},
\t\t\trm.ActionsBlock{Type: "actions", Actions: []rm.ActionItem{{
\t\t\t\tID: "freeze", Label: "Freeze", Tone: "danger",
\t\t\t\tTarget: map[string]any{
\t\t\t\t\t"type": "mutate", "actionId": "freeze", "actionClass": "emergency_stop",
\t\t\t\t\t"params": map[string]string{"runId": runID}, "confirm": "slide_with_reason",
\t\t\t\t\t"confirmTitle": "Freeze item?", "confirmSummary": "Freezes " + runID,
\t\t\t\t\t"requireFreshAuthMinutes": 15, "requirePasskeyAmr": true,
\t\t\t\t},
\t\t\t}}},
\t\t},
\t}
}

func envOr(k, fallback string) string {
\tif v := strings.TrimSpace(os.Getenv(k)); v != "" {
\t\treturn v
\t}
\treturn fallback
}
`,
    );
    fs.writeFileSync(
      path.join(absDir, 'Dockerfile'),
      `FROM golang:1.24-alpine AS build\nWORKDIR /src\nCOPY . .\nRUN CGO_ENABLED=0 go build -o /out/module .\nFROM gcr.io/distroless/static:nonroot\nCOPY --from=build /out/module /module\nUSER 65532:65532\nEXPOSE 8080\nENTRYPOINT ["/module"]\n`,
    );
  } else if (lang === 'python') {
    fs.writeFileSync(
      path.join(absDir, 'pyproject.toml'),
      `[project]\nname = "${id}"\nversion = "0.1.0"\nrequires-python = ">=3.11"\ndependencies = ["remote-module-sdk>=0.1.0", "uvicorn>=0.30"]\n\n[tool.uv]\npackage = false\n`,
    );
    fs.writeFileSync(
      path.join(absDir, 'app.py'),
      `# SPDX-License-Identifier: Apache-2.0
import os
from fastapi import Depends, FastAPI
from fastapi.responses import JSONResponse
from remote_module_sdk import ActionRequest, ActionResponse, Caller, ModuleApp, ValidationError, ScreenRequest, SlotRequest

app = FastAPI()
sdk = ModuleApp(
    app,
    module_id="${id}",
    display_name="${id}",
    cell_region=os.getenv("MODULE_CELL_REGION", "${region}"),
    hmac_key=os.getenv("MODULE_HMAC_SECRET", "dev-hmac-secret-change-me"),
    slots=["run_detail_links"],
    tab={"id": "${id}", "label": "${id}", "screenId": "overview"},
)

def _build_view(caller: Caller, run_id: str = "default") -> dict:
    action = {
        "id": "freeze",
        "label": "Freeze",
        "tone": "danger",
        "target": {
            "type": "mutate",
            "actionId": "freeze",
            "actionClass": "emergency_stop",
            "params": {"runId": run_id},
            "confirm": "slide_with_reason",
            "confirmTitle": "Freeze item?",
            "confirmSummary": f"Freezes {run_id}",
            "requireFreshAuthMinutes": 15,
            "requirePasskeyAmr": True,
        },
    }
    return {
        "title": "${id}",
        "generatedAt": sdk.now_rfc3339(),
        "viewEtag": sdk.mint_view_etag(caller=caller, state_digest="active:v1", actions=[action]),
        "blocks": [
            {"type": "metrics", "items": [{"label": "Status", "value": "Active", "tone": "good"}]},
            {"type": "actions", "actions": [action]},
        ],
    }

@app.post("/v1alpha1/slot")
async def slot(req: SlotRequest, caller: Caller = Depends(sdk.auth)) -> dict:
    return _build_view(caller, req.context.runId or "default")

@app.post("/v1alpha1/screen")
async def screen(req: ScreenRequest, caller: Caller = Depends(sdk.auth)):
    if req.screenId != "overview":
        return JSONResponse(status_code=404, content={"code": "NOT_FOUND", "message": "Unknown screenId."})
    return _build_view(caller, req.params.get("runId", "default"))

@app.post("/v1alpha1/action")
async def action(req: ActionRequest, caller: Caller = Depends(sdk.auth)):
    sdk.require_step_up(caller, max_age_minutes=15, require_passkey=req.actionId == "freeze")
    replay = await sdk.check_idempotent(req, caller)
    if replay is not None:
        return replay
    sdk.verify_view_and_confirm(req, caller, state_digest="active:v1")
    if not req.reason.strip():
        raise ValidationError({"reason": "Required."})
    async def _run() -> ActionResponse:
        return ActionResponse(statusMessage=f"Completed {req.actionId}", tone="good", refreshView=True)
    return await sdk.run_idempotent(req, caller, _run)
`,
    );
    fs.writeFileSync(
      path.join(absDir, 'Dockerfile'),
      `FROM python:3.12-slim\nWORKDIR /app\nRUN pip install --no-cache-dir "remote-module-sdk>=0.1.0" "uvicorn>=0.30"\nCOPY app.py .\nUSER 65532\nEXPOSE 8080\nCMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8080"]\n`,
    );
  } else {
    throw new Error(`Unsupported --lang "${lang}" (expected "go" or "python").`);
  }

  fs.writeFileSync(
    path.join(absDir, 'README.md'),
    `# ${id}\n\nStarter \`remote.module.v1alpha1\` module generated by \`@divergedev/remote-module-cli\`.\n\n## Validate\n\n\`\`\`bash\nremote-module validate --url http://127.0.0.1:8080 --mock-oidc --module-id ${id}\n\`\`\`\n`,
  );

  return absDir;
}
