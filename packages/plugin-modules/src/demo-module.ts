// SPDX-License-Identifier: Apache-2.0
import { useSessionStore } from '@divergedev/remote-core';
import { computeDisplayedConfirmHash } from './confirm-hash';
import { ModuleApiError } from './client';
import {
  MODULE_CONTRACT_VERSION,
  type ActionItem,
  type ActionRequest,
  type ActionResponse,
  type ManifestResponse,
  type ViewResponse,
} from './types';

interface DemoBudgetState {
  limitUsd: number;
  spentUsd: number;
  frozen: boolean;
  version: number;
}

const demoState: DemoBudgetState = {
  limitUsd: 25.0,
  spentUsd: 11.4,
  frozen: false,
  version: 1,
};

let lastDemoNonce = -1;

export function resetDemoModuleState(): void {
  demoState.limitUsd = 25.0;
  demoState.spentUsd = 11.4;
  demoState.frozen = false;
  demoState.version = 1;
}

function syncDemoSessionNonce(): void {
  const cur = useSessionStore.getState().demoSessionNonce;
  if (cur !== lastDemoNonce) {
    lastDemoNonce = cur;
    resetDemoModuleState();
  }
}

function demoEtag(): string {
  return `demo.${demoState.frozen ? 'frozen' : 'active'}.v${demoState.version}`;
}

function demoView(runId = 'demo-run-42'): ViewResponse {
  const rem = demoState.frozen ? 0 : Math.max(0, demoState.limitUsd - demoState.spentUsd);
  const tone = demoState.frozen || rem <= 0 ? 'danger' : rem / demoState.limitUsd < 0.25 ? 'warn' : 'good';
  const adjustTitle = demoState.frozen ? 'Unfreeze and adjust demo cap?' : 'Adjust demo budget cap?';
  const adjustSummary = demoState.frozen
    ? `Re-enables offline demo spend and updates cap for ${runId} (current cap: $${demoState.limitUsd.toFixed(2)}).`
    : `Updates offline demo spend cap for ${runId} (current cap: $${demoState.limitUsd.toFixed(2)}).`;

  const actions: ActionItem[] = [
    {
      id: 'adjust_budget_cap',
      label: demoState.frozen ? 'Unfreeze & Adjust Cap' : 'Adjust Task Budget Cap',
      tone: 'neutral',
      target: {
        type: 'mutate',
        actionId: 'adjust_budget_cap',
        actionClass: 'operate',
        params: { runId },
        confirm: 'slide_with_reason',
        confirmTitle: adjustTitle,
        confirmSummary: adjustSummary,
        reasonPlaceholder: 'Reason for demo cap change',
        requireFreshAuthMinutes: 15,
        requirePasskeyAmr: demoState.frozen || undefined,
        inputs: [
          {
            name: 'new_limit_usd',
            label: 'New Limit (USD)',
            type: 'number',
            required: true,
            placeholder: '40.00',
          },
        ],
      },
    },
  ];

  if (!demoState.frozen) {
    actions.push({
      id: 'freeze_budget',
      label: 'Freeze Task Budget',
      tone: 'danger',
      target: {
        type: 'mutate',
        actionId: 'freeze_budget',
        actionClass: 'emergency_stop',
        params: { runId },
        confirm: 'slide_with_reason',
        confirmTitle: 'Freeze demo budget?',
        confirmSummary: `Halts further offline demo spend for ${runId} (cap: $${demoState.limitUsd.toFixed(2)}).`,
        reasonPlaceholder: 'Why are you freezing this run?',
        requireFreshAuthMinutes: 15,
        requirePasskeyAmr: true,
      },
    });
  }

  return {
    title: 'LLM Spend (Offline Demo)',
    subtitle: `Run ${runId} · Zero network calls`,
    generatedAt: '2026-12-26T12:00:00Z',
    refreshAfterSeconds: 30,
    viewEtag: demoEtag(),
    blocks: [
      ...(demoState.frozen
        ? [
            {
              id: 'frozen-alert',
              type: 'alert' as const,
              tone: 'danger' as const,
              title: 'Budget Frozen (Demo)',
              body: 'Further simulated spend is halted. Use Unfreeze & Adjust Cap to resume.',
            },
          ]
        : [
            {
              id: 'demo-note',
              type: 'alert' as const,
              tone: 'neutral' as const,
              title: 'Offline Demo Mode',
              body: 'All data and actions stay in browser/device RAM with zero backend calls.',
            },
          ]),
      {
        id: 'kpis',
        type: 'metrics' as const,
        items: [
          { label: 'Spent', value: `$${demoState.spentUsd.toFixed(2)}` },
          { label: 'Cap', value: `$${demoState.limitUsd.toFixed(2)}` },
          { label: 'Remaining', value: `$${rem.toFixed(2)}`, tone },
        ],
      },
      {
        id: 'burn',
        type: 'chart' as const,
        variant: 'sparkline' as const,
        heading: 'Simulated Burn Rate',
        unit: 'USD',
        baseline: 'zero' as const,
        points: [
          { label: '10:00', value: 1.2 },
          { label: '10:30', value: 3.1 },
          { label: '11:00', value: 5.8 },
          { label: '11:30', value: 8.6 },
          { label: '12:00', value: demoState.spentUsd, tone },
        ],
      },
      {
        id: 'actions',
        type: 'actions' as const,
        actions,
      },
    ],
  };
}

export function getDemoManifest(): ManifestResponse {
  syncDemoSessionNonce();
  return {
    contractVersion: MODULE_CONTRACT_VERSION,
    moduleId: 'demo-spend',
    displayName: 'LLM Spend (Demo)',
    description: 'Offline demo module for App Store review and SE walkthroughs.',
    cellRegion: 'us',
    ownerTeam: 'finops-demo',
    tab: { id: 'demo-spend', label: 'Demo Spend', screenId: 'overview' },
    slots: ['run_detail_links', 'ops_sections'],
    allowedLinkOrigins: [],
  };
}

export function getDemoSlot(runId?: string): ViewResponse {
  syncDemoSessionNonce();
  return demoView(runId || 'demo-run-42');
}

export function getDemoScreen(screenId: string, params?: Record<string, string>): ViewResponse {
  syncDemoSessionNonce();
  if (screenId !== 'overview') {
    throw new ModuleApiError(404, { code: 'NOT_FOUND', message: `Unknown demo screen "${screenId}".` });
  }
  return demoView(params?.runId || 'demo-run-42');
}

export function invokeDemoAction(req: Omit<ActionRequest, 'client'>): ActionResponse {
  syncDemoSessionNonce();
  const runId = req.params?.runId || 'demo-run-42';
  if (req.expectedViewEtag !== demoEtag()) {
    throw new ModuleApiError(409, { code: 'VIEW_STALE', message: 'Demo view state changed; refresh first.' });
  }
  const isFreeze = req.actionId === 'freeze_budget';
  const expectedTitle = isFreeze
    ? 'Freeze demo budget?'
    : demoState.frozen
      ? 'Unfreeze and adjust demo cap?'
      : 'Adjust demo budget cap?';
  const expectedSummary = isFreeze
    ? `Halts further offline demo spend for ${runId} (cap: $${demoState.limitUsd.toFixed(2)}).`
    : demoState.frozen
      ? `Re-enables offline demo spend and updates cap for ${runId} (current cap: $${demoState.limitUsd.toFixed(2)}).`
      : `Updates offline demo spend cap for ${runId} (current cap: $${demoState.limitUsd.toFixed(2)}).`;

  const wantHash = computeDisplayedConfirmHash(req.actionId, expectedTitle, expectedSummary, req.params);
  if (req.displayedConfirmHash.toLowerCase() !== wantHash) {
    throw new ModuleApiError(409, { code: 'CONFIRM_MISMATCH', message: 'Confirmation hash mismatch.' });
  }
  if (!req.reason || !req.reason.trim()) {
    throw new ModuleApiError(422, {
      code: 'VALIDATION_ERROR',
      message: 'Please fix the highlighted fields.',
      fieldErrors: { reason: 'Audit reason is required.' },
    });
  }

  if (req.actionId === 'adjust_budget_cap') {
    const parsed = Number.parseFloat(req.inputs?.new_limit_usd ?? '');
    if (!Number.isFinite(parsed) || parsed <= 0) {
      throw new ModuleApiError(422, {
        code: 'VALIDATION_ERROR',
        message: 'Please fix the highlighted fields.',
        fieldErrors: { new_limit_usd: 'Enter a finite positive USD amount.' },
      });
    }
    demoState.limitUsd = parsed;
    demoState.frozen = false;
    demoState.version += 1;
    return {
      statusMessage: `Demo cap updated to $${parsed.toFixed(2)}.`,
      tone: 'good',
      refreshView: true,
    };
  }
  if (isFreeze) {
    demoState.frozen = true;
    demoState.version += 1;
    return {
      statusMessage: `Demo budget frozen for ${runId}.`,
      tone: 'warn',
      refreshView: true,
    };
  }
  throw new ModuleApiError(400, { code: 'INVALID_ARGUMENT', message: `Unknown demo action "${req.actionId}".` });
}
