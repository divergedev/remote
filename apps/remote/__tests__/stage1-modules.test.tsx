import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';

declare function require(id: string): unknown;
declare const __dirname: string;

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  usePathname: () => '/inbox',
  Slot: () => null,
}));
import { QueryClient } from '@tanstack/react-query';
import {
  authAdapter,
  computeTokenKey,
  discoverV3OrgBundle,
  logicalKeyFor,
  parsePairingInput,
  SessionErrorBanner,
  sha256Hex,
  useSessionStore,
  type CellConfig,
  type ResolvedPluginTab,
} from '@divergedev/remote-core';
import {
  BlockRenderer,
  computeDisplayedConfirmHash,
  isAllowedModuleExternalUrl,
  ModuleScreen,
  ParameterSheet,
  resolveModuleEndpointUrl,
  scopeSlotContext,
  type ModuleBlock,
} from '@divergedev/remote-plugin-modules';
import { isTabActive, selectMobileTabs } from '@divergedev/remote-shell/TabsLayout';

const GOLDEN_CONFIRM_HASH =
  'ffb2bfebb3b5f79b2f800be1de5293e93c9dfa2185aea67f0233319ee64c249e';

function makeCell(overrides: Partial<CellConfig> = {}): CellConfig {
  return {
    id: overrides.cellId ?? overrides.moduleId ?? 'us-prod',
    orgId: 'acme',
    cellId: 'us-prod',
    plane: 'converge',
    environmentTier: 'prod',
    apiBaseUrl: 'https://converge-us.example.com',
    webBaseUrl: 'https://studio-us.example.com',
    universalLinkHost: 'events-us.example.com',
    issuer: 'https://id.example.com',
    mobileClientId: 'converge-mobile',
    scopes: ['openid', 'profile', 'email', 'offline_access'],
    redirectUri: 'https://events-us.example.com/auth/mobile/callback',
    cellRegion: 'us',
    displayName: 'US Prod',
    ...overrides,
  };
}

describe('Stage 1 core crypto & golden vector', () => {
  it('computes standard FIPS 180-4 SHA-256 vectors synchronously', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('matches cross-SDK displayedConfirmHash golden vector and strips BiDi controls', () => {
    expect(
      computeDisplayedConfirmHash(
        'freeze_budget',
        'Freeze task budget?',
        'Halts further spend for run wf-1.',
        { b: '2', a: '1' },
      ),
    ).toBe(GOLDEN_CONFIRM_HASH);

    expect(
      computeDisplayedConfirmHash(
        'freeze_budget',
        'Freeze\u202E task budget?',
        'Halts\u200B further spend for run wf-1.',
        { a: '1', b: '2' },
      ),
    ).toBe(GOLDEN_CONFIRM_HASH);
  });

  it('excludes webApiPath from computeTokenKey', () => {
    const base = makeCell({
      plane: 'module',
      moduleId: 'spend-prod',
      apiBaseUrl: 'https://spend.example.com',
      webApiPath: '/ext/spend-prod',
    });
    const movedProxy = { ...base, webApiPath: '/ext/spend-v2' };
    const rotatedIssuer = { ...base, issuer: 'https://id2.example.com' };

    expect(computeTokenKey(base)).toBe(computeTokenKey(movedProxy));
    expect(computeTokenKey(base)).not.toBe(computeTokenKey(rotatedIssuer));
  });
});

describe('Stage 1 v3 org pairing bundle validation', () => {
  const validV3 = {
    v: 3,
    orgId: 'acme',
    orgLabel: 'Acme',
    cells: [
      {
        cellId: 'us-prod',
        plane: 'converge',
        environmentTier: 'prod',
        apiUrl: 'https://converge-us.example.com',
        webUrl: 'https://studio-us.example.com',
        cellRegion: 'us',
        displayName: 'US Prod',
      },
      {
        cellId: 'us-stg',
        plane: 'converge',
        environmentTier: 'staging',
        apiUrl: 'https://converge-us-stg.example.com',
        cellRegion: 'us',
        displayName: 'US Staging',
      },
    ],
    modules: [
      {
        moduleId: 'spend-prod',
        apiUrl: 'https://spend.example.com',
        webApiPath: '/ext/spend-prod',
        cellRegion: 'us',
        boundCellIds: ['us-prod'],
        allowedLinkOrigins: ['https://spend.example.com'],
        contextScopes: ['repo_path'],
        displayName: 'Task Spend',
      },
    ],
  };

  it('parses valid v3 bundle with multiple cells per region and modules', () => {
    const parsed = parsePairingInput(JSON.stringify(validV3));
    expect(parsed.v).toBe(3);
    if (parsed.v === 3) {
      expect(parsed.orgId).toBe('acme');
      expect(parsed.cells).toHaveLength(2);
      expect(parsed.modules).toHaveLength(1);
    }
  });

  it('rejects policy on unsigned v3 QR/paste bundle', () => {
    expect(() =>
      parsePairingInput(JSON.stringify({ ...validV3, policy: { disableClipboard: true } })),
    ).toThrow(/policy|unexpected key|signed/i);
  });

  it('rejects missing cellRegion, invalid webApiPath, and Converge origin in allowedLinkOrigins', () => {
    expect(() =>
      parsePairingInput(
        JSON.stringify({
          ...validV3,
          cells: [{ cellId: 'us-prod', plane: 'converge', apiUrl: 'https://c.example.com' }],
        }),
      ),
    ).toThrow(/cellRegion/i);

    expect(() =>
      parsePairingInput(
        JSON.stringify({
          ...validV3,
          modules: [{ ...validV3.modules[0], webApiPath: '/api/evil' }],
        }),
      ),
    ).toThrow(/webApiPath|\/ext\//i);

    expect(() =>
      parsePairingInput(
        JSON.stringify({
          ...validV3,
          modules: [
            {
              ...validV3.modules[0],
              allowedLinkOrigins: ['https://converge-us.example.com'],
            },
          ],
        }),
      ),
    ).toThrow(/allowedLinkOrigins|Converge/i);
  });
});

describe('Stage 1 session-store multi-env keying & module binding', () => {
  beforeEach(() => {
    useSessionStore.setState({
      pairedCells: [],
      activeCellUrl: null,
      principalId: null,
      sessionEpoch: 0,
      cellsRevision: 0,
      lastError: null,
      errorsByKey: Object.create(null),
      moduleAuthStatus: Object.create(null),
      orgPolicy: {},
    });
  });

  it('allows multiple Converge cells in the same region with distinct cellIds and binds modules', () => {
    const qc = new QueryClient();
    const prod = makeCell({
      cellId: 'us-prod',
      apiBaseUrl: 'https://converge-us.example.com',
      displayName: 'US Prod',
    });
    const stg = makeCell({
      cellId: 'us-stg',
      environmentTier: 'staging',
      apiBaseUrl: 'https://converge-us-stg.example.com',
      displayName: 'US Staging',
    });
    const mod = makeCell({
      id: 'spend-prod',
      moduleId: 'spend-prod',
      plane: 'module',
      apiBaseUrl: 'https://spend.example.com',
      boundCellIds: ['us-prod'],
      displayName: 'Task Spend',
    });
    prod.logicalKey = logicalKeyFor(prod);
    stg.logicalKey = logicalKeyFor(stg);
    mod.logicalKey = logicalKeyFor(mod);

    useSessionStore.getState().addOrUpdateCells([prod, stg, mod], qc, prod.apiBaseUrl);
    expect(useSessionStore.getState().pairedCells).toHaveLength(3);
    expect(useSessionStore.getState().getModulesForActiveCell()).toHaveLength(1);

    useSessionStore.getState().switchCell(stg.apiBaseUrl, qc);
    expect(useSessionStore.getState().getModulesForActiveCell()).toHaveLength(0);

    useSessionStore.getState().setModuleAuthStatus(mod.logicalKey!, 'connected');
    expect(useSessionStore.getState().moduleAuthStatus[mod.logicalKey!]).toBe('connected');
  });

  it('rejects duplicate logicalKey across different origins', () => {
    const qc = new QueryClient();
    const c1 = makeCell({ apiBaseUrl: 'https://c1.example.com' });
    const c2 = makeCell({ apiBaseUrl: 'https://c2.example.com' });
    useSessionStore.getState().addOrUpdateCell(c1, qc, true);
    expect(() => useSessionStore.getState().addOrUpdateCell(c2, qc, false)).toThrow(/already paired/i);
  });
});

describe('Stage 1 plugin-modules client & UI blocks', () => {
  it('routes Web through /ext/ and Native directly to apiBaseUrl', () => {
    const mod = makeCell({
      plane: 'module',
      moduleId: 'spend-prod',
      apiBaseUrl: 'https://spend.example.com',
      webApiPath: '/ext/spend-prod',
    });
    expect(resolveModuleEndpointUrl(mod, 'screen', true, 'https://studio.example.com')).toBe(
      'https://studio.example.com/ext/spend-prod/v1alpha1/screen',
    );
    expect(resolveModuleEndpointUrl(mod, 'screen', false)).toBe(
      'https://spend.example.com/v1alpha1/screen',
    );
    expect(() =>
      resolveModuleEndpointUrl({ ...mod, webApiPath: '' }, 'screen', true, 'https://studio.example.com'),
    ).toThrow(/\/ext\//i);
  });

  it('enforces external URL allowlist and contextScopes filtering', () => {
    expect(
      isAllowedModuleExternalUrl('https://spend.example.com/details', ['https://spend.example.com']),
    ).toBe(true);
    expect(
      isAllowedModuleExternalUrl('http://spend.example.com/details', ['https://spend.example.com']),
    ).toBe(false);
    expect(
      isAllowedModuleExternalUrl('https://evil.example.com/', ['https://spend.example.com']),
    ).toBe(false);

    const scoped = scopeSlotContext(
      { cellRegion: 'us', runId: 'r1', repoPath: 'org/repo', branch: 'main' },
      ['repo_path'],
    );
    expect(scoped).toEqual({ cellRegion: 'us', runId: 'r1', repoPath: 'org/repo' });
  });

  it('renders all 9 block types and safely falls back for unknown blocks', async () => {
    const blocks = [
      { type: 'metric_row', items: [{ label: 'Spend', value: '$12', tone: 'ok' }] },
      { type: 'key_value_list', title: 'Meta', items: [{ key: 'Owner', value: 'FinOps' }] },
      {
        type: 'table',
        columns: [{ key: 'id', label: 'ID' }],
        rows: [{ id: '1', cells: { id: 'wf-1' } }],
      },
      {
        type: 'timeline',
        events: [{ id: 'e1', title: 'Budget updated', timestamp: '2026-12-25T00:00:00Z' }],
      },
      { type: 'callout', tone: 'warn', message: 'Near limit\u202E' },
      {
        type: 'action_bar',
        actions: [{ kind: 'open_screen', label: 'Details', screenId: 'details' }],
      },
      { type: 'empty_state', title: 'All clear' },
      {
        type: 'chart',
        title: 'Daily spend',
        variant: 'bar',
        labels: ['Mon', 'Tue'],
        series: [{ id: 's1', label: 'USD', values: [10, 20], tone: 'ok' }],
        unit: 'USD',
      },
      {
        type: 'filter_bar',
        controls: [{ kind: 'search', key: 'q', label: 'Search' }],
      },
      { type: 'future_widget' } as unknown as ModuleBlock,
    ] as ModuleBlock[];

    const { getByText } = await render(<BlockRenderer blocks={blocks} />);
    expect(getByText('$12')).toBeTruthy();
    expect(getByText('FinOps')).toBeTruthy();
    expect(getByText('wf-1')).toBeTruthy();
    expect(getByText('Budget updated')).toBeTruthy();
    expect(getByText('Near limit')).toBeTruthy();
    expect(getByText('Details')).toBeTruthy();
    expect(getByText('All clear')).toBeTruthy();
    expect(getByText('Daily spend')).toBeTruthy();
    expect(getByText('Search')).toBeTruthy();
    expect(getByText(/Unsupported block type: future_widget/)).toBeTruthy();
  });

  it('renders ParameterSheet with inline fieldErrors and invokes submit for operate actions', async () => {
    const onSubmit = jest.fn();
    const { getByText, getByLabelText } = await render(
      <ParameterSheet
        visible
        action={{
          kind: 'mutate',
          label: 'Update Cap',
          actionId: 'adjust_budget_cap',
          riskClass: 'operate',
          confirmTitle: 'Update task budget cap',
          confirmSummary: 'Applies immediately to run wf-1.',
          inputs: [{ key: 'new_limit_usd', label: 'New limit (USD)', inputType: 'number', required: true, defaultValue: '20' }],
        }}
        fieldErrors={{ new_limit_usd: 'Must be <= 500 USD' }}
        onCancel={jest.fn()}
        onSubmit={onSubmit}
      />,
    );
    expect(getByText('Must be <= 500 USD')).toBeTruthy();
    await fireEvent.changeText(getByLabelText('New limit (USD)'), '50');
    await fireEvent.press(getByText('Update Cap'));
    expect(onSubmit).toHaveBeenCalledWith({ new_limit_usd: '50' }, '');
  });
});

describe('Stage 1 adaptive 5-tab navigation', () => {
  const mkTab = (id: string, label: string, match: string): ResolvedPluginTab => ({
    id,
    pluginId: id,
    label,
    href: match,
    match,
    order: 1,
  });

  it('selects Inbox·Missions·Floor·Diverge·More when Diverge + Modules are present', () => {
    const tabs = [
      mkTab('inbox', 'Inbox', '/inbox'),
      mkTab('missions', 'Missions', '/missions'),
      mkTab('floor', 'Floor', '/floor'),
      mkTab('catalog', 'Catalog', '/catalog'),
      mkTab('modules', 'Modules', '/p/modules'),
      mkTab('ops', 'Ops', '/ops'),
      mkTab('diverge', 'Diverge', '/p/diverge'),
    ];
    const selected = selectMobileTabs(tabs);
    expect(selected.map((t) => t.id)).toEqual(['inbox', 'missions', 'floor', 'diverge', 'more']);
    expect(isTabActive('/ops', selected[4])).toBe(true);
    expect(isTabActive('/p/modules/spend/overview', selected[4])).toBe(true);
  });
});

describe('OpenAPI 3.0.3 portable subset guard', () => {
  it('verifies remote-module-v1alpha1.openapi.yaml adheres to portable codegen rules', () => {
    const fs = require('node:fs') as { readFileSync: (p: string, enc: string) => string };
    const path = require('node:path') as { resolve: (...parts: string[]) => string };
    const specPath = path.resolve(__dirname, '../../../contracts/remote-module-v1alpha1.openapi.yaml');
    const raw = fs.readFileSync(specPath, 'utf8');
    expect(raw).toContain('openapi: 3.0.3');
    expect(raw).toContain('/v1alpha1/manifest:');
    expect(raw).toContain('/v1alpha1/slot:');
    expect(raw).toContain('/v1alpha1/screen:');
    expect(raw).toContain('/v1alpha1/action:');
    expect(raw).not.toMatch(/^\s*allOf:/m);
    expect(raw).not.toMatch(/type:\s*\[/);
    expect(raw).not.toMatch(/^\s*additionalProperties:\s*true\b/m);
    expect(raw).toContain('discriminator:');
    expect(raw).toContain('metric_row:');
    expect(raw).toContain('filter_bar:');
    expect(raw).toContain('chart:');
  });
});

describe('Stage 1 review hardening', () => {
  beforeEach(() => {
    useSessionStore.setState({
      pairedCells: [],
      activeCellUrl: null,
      principalId: null,
      sessionEpoch: 0,
      cellsRevision: 0,
      lastError: null,
      errorsByKey: Object.create(null),
      moduleAuthStatus: Object.create(null),
      orgPolicy: {},
    });
  });

  it('rejects duplicate (issuer, mobileClientId) between two modules and invalid boundCellIds', async () => {
    const mkDoc = (url: string, extra: Record<string, unknown> = {}) => ({
      ok: true,
      status: 200,
      redirected: false,
      url: `${url}/auth/config`,
      json: async () => ({
        plane: 'converge',
        issuer: 'https://id.example.com',
        mobileClientId: 'cell-client',
        apiBaseUrl: url,
        webBaseUrl: 'https://studio.example.com',
        redirectUri: 'https://events.example.com/auth/mobile/callback',
        universalLinkHost: 'events.example.com',
        cellRegion: 'us',
        displayName: 'Test',
        ...extra,
      }),
    });

    const dupModuleClientBundle = {
      v: 3 as const,
      orgId: 'acme',
      cells: [
        {
          cellId: 'us-prod',
          plane: 'converge',
          apiUrl: 'https://converge-us.example.com',
          cellRegion: 'us',
        },
      ],
      modules: [
        { moduleId: 'mod-a', apiUrl: 'https://mod-a.example.com', cellRegion: 'us' },
        { moduleId: 'mod-b', apiUrl: 'https://mod-b.example.com', cellRegion: 'us' },
      ],
    };
    const fetchMock = jest.fn(async (url: string) => {
      if (url.startsWith('https://converge-us.example.com')) {
        return mkDoc('https://converge-us.example.com');
      }
      if (url.startsWith('https://mod-a.example.com')) {
        return mkDoc('https://mod-a.example.com', { plane: 'module', moduleId: 'mod-a', mobileClientId: 'shared-mod-client' });
      }
      return mkDoc('https://mod-b.example.com', { plane: 'module', moduleId: 'mod-b', mobileClientId: 'shared-mod-client' });
    }) as unknown as typeof fetch;

    await expect(discoverV3OrgBundle(dupModuleClientBundle, fetchMock)).rejects.toThrow(/must not reuse/i);

    const badBoundBundle = {
      v: 3 as const,
      orgId: 'acme',
      cells: [
        {
          cellId: 'us-prod',
          plane: 'converge',
          apiUrl: 'https://converge-us.example.com',
          cellRegion: 'us',
        },
      ],
      modules: [
        {
          moduleId: 'mod-a',
          apiUrl: 'https://mod-a.example.com',
          cellRegion: 'us',
          boundCellIds: ['nonexistent-cell'],
        },
      ],
    };
    await expect(discoverV3OrgBundle(badBoundBundle, fetchMock)).rejects.toThrow(/unknown boundCellId/i);
  });

  it('blocks ModuleScreen submit client-side on sensitive DLP input without calling fetch', async () => {
    const qc = new QueryClient();
    const cell = makeCell();
    cell.logicalKey = logicalKeyFor(cell);
    const mod = makeCell({
      id: 'spend-prod',
      moduleId: 'spend-prod',
      plane: 'module',
      apiBaseUrl: 'https://spend.example.com',
      webApiPath: '/ext/spend-prod',
      boundCellIds: ['us-prod'],
      displayName: 'Task Spend',
    });
    mod.logicalKey = logicalKeyFor(mod);
    useSessionStore.getState().addOrUpdateCells([cell, mod], qc, cell.apiBaseUrl);

    const origFetch = globalThis.fetch;
    const fetchSpy = jest.fn(async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json; charset=utf-8' },
      text: async () =>
        JSON.stringify({
          title: 'Spend',
          generatedAt: '2026-12-25T00:00:00Z',
          viewEtag: 'etag-1.sig',
          blocks: [
            {
              type: 'action_bar',
              actions: [
                {
                  kind: 'mutate',
                  label: 'Update Note',
                  actionId: 'update_note',
                  riskClass: 'operate',
                  confirmTitle: 'Confirm Note Update',
                  confirmSummary: 'Saves note.',
                  inputs: [{ key: 'note', label: 'Note', inputType: 'text', required: true }],
                },
              ],
            },
          ],
        }),
    }));
    const tokenSpy = jest.spyOn(authAdapter, 'getValidAccessToken').mockResolvedValue('mock-tok');
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    try {
      const { getByText, getAllByText, getByLabelText } = await render(
        <ModuleScreen
          pluginId="modules"
          path="spend-prod/overview"
          params={{ moduleId: 'spend-prod', screenId: 'overview' }}
        />,
      );
      await waitFor(() => expect(getByText('Update Note')).toBeTruthy());
      const callsBeforeSubmit = fetchSpy.mock.calls.length;

      await fireEvent.press(getByText('Update Note'));
      await fireEvent.changeText(getByLabelText('Note'), 'leaked token sk-1234567890abcdef');
      const submitBtns = getAllByText('Update Note');
      await fireEvent.press(submitBtns[submitBtns.length - 1]);

      await waitFor(() => expect(getByText(/Blocked before sending/i)).toBeTruthy());
      expect(fetchSpy.mock.calls.length).toBe(callsBeforeSubmit);
    } finally {
      tokenSpy.mockRestore();
      globalThis.fetch = origFetch;
    }
  });

  it('SessionErrorBanner resolves error by logicalKey and displays +1 badge for extraErrors', async () => {
    const qc = new QueryClient();
    const cell = makeCell();
    cell.logicalKey = logicalKeyFor(cell);
    useSessionStore.getState().addOrUpdateCell(cell, qc, true);

    useSessionStore.getState().setLastError({
      kind: 'RATE_LIMITED',
      code: 'RESOURCE_EXHAUSTED',
      message: 'Primary cell throttled',
      logicalKey: cell.logicalKey,
      cellUrl: cell.apiBaseUrl,
      plane: 'converge',
      retryable: true,
      requiresStepUp: false,
      requiresPasskey: false,
    });
    useSessionStore.getState().setLastError({
      kind: 'INTERNAL',
      code: 'INTERNAL',
      message: 'Secondary module error',
      logicalKey: 'acme\0module\0spend-prod\0us',
      cellUrl: 'https://spend.example.com',
      plane: 'module',
      retryable: false,
      requiresStepUp: false,
      requiresPasskey: false,
    });

    const { getByText } = await render(<SessionErrorBanner plane="converge" />);
    expect(getByText('Primary cell throttled')).toBeTruthy();
    expect(getByText('+1')).toBeTruthy();
  });
});
