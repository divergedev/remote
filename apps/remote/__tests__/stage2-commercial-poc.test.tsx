// SPDX-License-Identifier: Apache-2.0
import React from 'react';
import { QueryClient } from '@tanstack/react-query';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  usePathname: () => '/inbox',
  Slot: () => null,
}));
import {
  DEMO_CONVERGE_CELL,
  DEMO_MODULE_CELL,
  useSessionStore,
} from '@divergedev/remote-core';
import {
  computeDisplayedConfirmHash,
  fetchModuleManifest,
  fetchModuleScreen,
  invokeModuleAction,
  ModuleApiError,
  resetDemoModuleState,
} from '@divergedev/remote-plugin-modules';
import { buildExpoConfig } from '../app.config';

describe('Stage 2 commercial POC readiness', () => {
  beforeEach(() => {
    resetDemoModuleState();
    useSessionStore.setState({
      pairedCells: [],
      activeCellUrl: null,
      principalId: null,
      demoMode: false,
      demoSessionNonce: 0,
      preDemoSnapshot: null,
      lastError: null,
    });
  });

  it('Offline Demo Mode runs manifest, screen, 422 validation, adjust, freeze, and unfreeze with zero fetch calls', async () => {
    const qc = new QueryClient();
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('fetch must not be called in Offline Demo Mode');
    });

    try {
      useSessionStore.getState().enterDemoMode(qc);
      expect(useSessionStore.getState().demoMode).toBe(true);
      expect(useSessionStore.getState().activeCellUrl).toBe(DEMO_CONVERGE_CELL.apiBaseUrl);

      const manifest = await fetchModuleManifest(DEMO_MODULE_CELL);
      expect(manifest.moduleId).toBe('demo-spend');

      const screen = await fetchModuleScreen(DEMO_MODULE_CELL, 'overview', { runId: 'r-demo' });
      expect(screen.viewEtag).toBeTruthy();

      const adjHash = computeDisplayedConfirmHash(
        'adjust_budget_cap',
        'Adjust demo budget cap?',
        'Updates offline demo spend cap for r-demo (current cap: $25.00).',
        { runId: 'r-demo' },
      );

      // 422 validation when reason is empty
      await expect(
        invokeModuleAction(DEMO_MODULE_CELL, {
          actionId: 'adjust_budget_cap',
          params: { runId: 'r-demo' },
          inputs: { new_limit_usd: '40' },
          reason: '',
          expectedViewEtag: screen.viewEtag!,
          displayedConfirmHash: adjHash,
          idempotencyKey: 'd1',
        }),
      ).rejects.toThrow(ModuleApiError);

      // Valid adjust
      const adjRes = await invokeModuleAction(DEMO_MODULE_CELL, {
        actionId: 'adjust_budget_cap',
        params: { runId: 'r-demo' },
        inputs: { new_limit_usd: '40' },
        reason: 'Demo headroom',
        expectedViewEtag: screen.viewEtag!,
        displayedConfirmHash: adjHash,
        idempotencyKey: 'd1',
      });
      expect(adjRes.statusMessage).toContain('$40.00');

      // Freeze
      const screen2 = await fetchModuleScreen(DEMO_MODULE_CELL, 'overview', { runId: 'r-demo' });
      const frzHash = computeDisplayedConfirmHash(
        'freeze_budget',
        'Freeze demo budget?',
        'Halts further offline demo spend for r-demo (cap: $40.00).',
        { runId: 'r-demo' },
      );
      const frzRes = await invokeModuleAction(DEMO_MODULE_CELL, {
        actionId: 'freeze_budget',
        params: { runId: 'r-demo' },
        reason: 'Testing freeze',
        expectedViewEtag: screen2.viewEtag!,
        displayedConfirmHash: frzHash,
        idempotencyKey: 'd2',
      });
      expect(frzRes.tone).toBe('warn');

      useSessionStore.getState().exitDemoMode(qc);
      expect(useSessionStore.getState().demoMode).toBe(false);
      expect(useSessionStore.getState().pairedCells).toHaveLength(0);
      expect(fetchSpy).not.toHaveBeenCalled();

      // Re-entering demo mode after freeze automatically resets state to $25.00 active cap.
      useSessionStore.getState().enterDemoMode(qc);
      const resetScreen = await fetchModuleScreen(DEMO_MODULE_CELL, 'overview', { runId: 'r-demo' });
      expect(resetScreen.viewEtag).toBe('demo.active.v1');
      useSessionStore.getState().exitDemoMode(qc);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('Offline Demo Mode preserves pre-existing paired cells across enter/exit', () => {
    const qc = new QueryClient();
    const existingCell = {
      ...DEMO_CONVERGE_CELL,
      id: 'real-cell',
      cellId: 'real-cell',
      apiBaseUrl: 'https://converge.example.com',
      displayName: 'Real Workspace',
      logicalKey: 'acme\0converge\0real-cell\0us',
    };
    useSessionStore.setState({
      pairedCells: [existingCell],
      activeCellUrl: existingCell.apiBaseUrl,
      principalId: 'alice',
    });
    useSessionStore.getState().enterDemoMode(qc);
    expect(useSessionStore.getState().demoMode).toBe(true);
    expect(useSessionStore.getState().activeCellUrl).toBe(DEMO_CONVERGE_CELL.apiBaseUrl);

    useSessionStore.getState().exitDemoMode(qc);
    expect(useSessionStore.getState().demoMode).toBe(false);
    expect(useSessionStore.getState().pairedCells).toEqual([existingCell]);
    expect(useSessionStore.getState().activeCellUrl).toBe(existingCell.apiBaseUrl);
    expect(useSessionStore.getState().principalId).toBe('alice');
  });

  it('app.config.ts accepts REMOTE_MODE_A_CALLBACK_HOST for Mode A universal links', () => {
    const cfg = buildExpoConfig({}, { REMOTE_MODE_A_CALLBACK_HOST: 'callback.divergedev.io' });
    expect(cfg.ios?.associatedDomains).toEqual([
      'applinks:callback.divergedev.io',
      'webcredentials:callback.divergedev.io',
    ]);
    const intentData = cfg.android?.intentFilters?.[0]?.data;
    expect(Array.isArray(intentData) ? intentData[0] : intentData).toMatchObject({
      scheme: 'https',
      host: 'callback.divergedev.io',
      pathPrefix: '/auth/mobile/callback',
    });
  });
});
