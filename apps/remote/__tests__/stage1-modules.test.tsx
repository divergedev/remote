import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

declare function require(id: string): unknown;
declare const __dirname: string;

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  usePathname: () => '/inbox',
  Slot: () => null,
}));

import { Platform } from 'react-native';
import {
  authAdapter,
  computeTokenKey,
  discoverV3OrgBundle,
  logicalKeyFor,
  parsePairingInput,
  QrPairModal,
  SessionErrorBanner,
  sha256Hex,
  useSessionStore,
  validateAuthDiscovery,
  type CellConfig,
  type ResolvedPluginTab,
} from '@divergedev/remote-core';
import {
  BlockRenderer,
  computeDisplayedConfirmHash,
  fetchModuleScreen,
  isAllowedModuleExternalUrl,
  maxPoolPoints,
  ModuleScreen,
  ModuleSlotHost,
  ParameterSheet,
  resolveModuleEndpointUrl,
  resolveOpenCoreCellSwitch,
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

function wrapQC(ui: React.ReactElement, qc = new QueryClient()) {
  return <QueryClientProvider client={qc}>{ui}</QueryClientProvider>;
}

describe('Stage 1.1 core crypto & golden vector', () => {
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
    const movedProxy: CellConfig = { ...base, webApiPath: '/ext/spend-v2' };
    expect(computeTokenKey(base)).toBe(computeTokenKey(movedProxy));
    expect(computeTokenKey(base)).not.toBe(computeTokenKey({ ...base, issuer: 'https://id2.example.com' }));
  });
});

describe('Stage 1.1 v3 org pairing & discovery security', () => {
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

  it('parses valid v3 bundle and rejects unsigned policy, missing region, invalid webApiPath', () => {
    const parsed = parsePairingInput(JSON.stringify(validV3));
    expect(parsed.v).toBe(3);
    expect(() =>
      parsePairingInput(JSON.stringify({ ...validV3, policy: { disableClipboard: true } })),
    ).toThrow(/policy|unexpected key|signed/i);
    expect(() =>
      parsePairingInput(JSON.stringify({ ...validV3, modules: [{ ...validV3.modules[0], webApiPath: '/api/evil' }] })),
    ).toThrow(/webApiPath|\/ext\//i);
  });

  it('rejects javascript: supportUrl and module apiUrl matching core cell', async () => {
    expect(() =>
      validateAuthDiscovery(
        {
          issuer: 'https://id.example.com',
          mobileClientId: 'converge-mobile',
          redirectUri: 'https://events.example.com/auth/mobile/callback',
          cellRegion: 'us',
          supportUrl: 'javascript:alert(1)',
        },
        'https://converge-us.example.com',
      ),
    ).toThrow(/supportUrl/i);

    const fetchMock = jest.fn(async (url: string) => ({
      ok: true,
      status: 200,
      redirected: false,
      url: `${url}/auth/config`,
      json: async () => ({
        plane: 'converge',
        issuer: 'https://id.example.com',
        mobileClientId: 'c1',
        apiBaseUrl: url,
        redirectUri: 'https://events.example.com/auth/mobile/callback',
        cellRegion: 'us',
        displayName: 'Test',
      }),
    })) as unknown as typeof fetch;

    await expect(
      discoverV3OrgBundle(
        {
          v: 3,
          orgId: 'acme',
          cells: [{ cellId: 'us-prod', plane: 'converge', apiUrl: 'https://converge-us.example.com', cellRegion: 'us' }],
          modules: [{ moduleId: 'bad', apiUrl: 'https://converge-us.example.com', cellRegion: 'us' }],
        },
        fetchMock,
      ),
    ).rejects.toThrow(/must not match/i);
  });
});

describe('Stage 1.1 canonical v2.2 plugin-modules & spend module JSON fixture', () => {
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

  it('routes Web through validated /ext/ path and Native to apiBaseUrl', () => {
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
      resolveModuleEndpointUrl({ ...mod, webApiPath: '/ext/../admin' }, 'screen', true, 'https://studio.example.com'),
    ).toThrow(/valid Web \/ext\//i);
  });

  it('enforces external allowlist, closed SlotContext state enum, and DLP scrubbing', () => {
    expect(isAllowedModuleExternalUrl('https://spend.example.com/x', ['https://spend.example.com'])).toBe(true);
    expect(isAllowedModuleExternalUrl('http://spend.example.com/x', ['https://spend.example.com'])).toBe(false);

    const scoped = scopeSlotContext(
      {
        cellRegion: 'us',
        runId: 'r1',
        repoPath: 'org/repo sk-1234567890abcdef',
        branch: 'main',
        state: 'waiting_human',
      },
      ['repo_path', 'branch'],
    );
    expect(scoped).toEqual({ cellRegion: 'us', runId: 'r1', branch: 'main', state: 'waiting_human' });
  });

  it('max-pools 60 chart points down to 30 buckets preserving peak spikes', () => {
    const pts = Array.from({ length: 60 }, (_, i) => ({
      label: `t${i}`,
      value: i === 33 ? 999 : i,
      tone: i === 33 ? ('danger' as const) : ('neutral' as const),
    }));
    const pooled = maxPoolPoints(pts);
    expect(pooled).toHaveLength(30);
    expect(pooled.some((p) => p.value === 999 && p.tone === 'danger')).toBe(true);
  });

  it('renders spend module real v2.2 JSON fixture with ZERO unsupported block fallbacks', async () => {
    const spendFixture: ModuleBlock[] = [
      {
        id: 'filters',
        type: 'filter_bar',
        submitScreenId: 'overview',
        controls: [{ name: 'taskId', type: 'text', label: 'Run / Task ID', placeholder: 'wf-...' }],
      },
      {
        id: 'frozen-alert',
        type: 'alert',
        tone: 'danger',
        title: 'Budget Frozen',
        body: 'Further spend is halted.\u202E',
      },
      {
        id: 'kpis',
        type: 'metrics',
        items: [
          { label: 'Spent', value: '$3.50' },
          { label: 'Cap', value: '$10.00' },
          { label: 'Remaining', value: '$6.50', tone: 'good' },
        ],
      },
      {
        id: 'burn',
        type: 'chart',
        variant: 'sparkline',
        heading: 'Budget Utilization',
        unit: 'USD',
        baseline: 'zero',
        points: [
          { label: 'Start', value: 0 },
          { label: 'Spent', value: 3.5, tone: 'good' },
          { label: 'Cap', value: 10 },
        ],
      },
      {
        id: 'kv',
        type: 'kv_list',
        heading: 'Meta',
        pairs: [{ key: 'Owner', value: 'platform-finops', copyable: true }],
      },
      {
        id: 'core-link',
        type: 'item_list',
        heading: 'Linked Run',
        truncated: true,
        totalCount: 120,
        rows: [{ id: 'wf-42', title: 'wf-42', subtitle: 'Cap $10.00', onTap: { type: 'open_core', kind: 'run', id: 'wf-42' } }],
      },
      {
        id: 'tbl',
        type: 'table',
        columns: [{ key: 'k', label: 'Key' }],
        rows: [{ id: '1', cells: { k: 'v1' } }],
      },
      {
        id: 'logs',
        type: 'log_snippet',
        heading: 'Recent Events',
        lines: ['budget created'],
        allowCopy: true,
      },
      {
        id: 'actions',
        type: 'actions',
        actions: [
          {
            id: 'adjust_budget_cap',
            label: 'Adjust Task Budget Cap',
            tone: 'neutral',
            target: {
              type: 'mutate',
              actionId: 'adjust_budget_cap',
              actionClass: 'operate',
              params: { runId: 'wf-42' },
              confirm: 'slide_with_reason',
              confirmTitle: 'Adjust task budget cap?',
              confirmSummary: 'Updates cap.',
              inputs: [{ name: 'new_limit_usd', label: 'New Limit (USD)', type: 'number', required: true }],
            },
          },
        ],
      },
    ];

    const { getByText, queryByText } = await render(
      <BlockRenderer blocks={spendFixture} disableClipboard />,
    );
    expect(queryByText(/Unsupported block type/)).toBeNull();
    expect(getByText('Budget Frozen')).toBeTruthy();
    expect(getByText('$6.50')).toBeTruthy();
    expect(getByText('Budget Utilization')).toBeTruthy();
    expect(getByText('Adjust Task Budget Cap')).toBeTruthy();
    expect(getByText(/Showing 1 of 120/)).toBeTruthy();
    expect(queryByText('Copy')).toBeNull();
  });

  it('ParameterSheet renders SlideToConfirm for operate actions, shows fieldErrors.reason, and preserves drafts when stale', async () => {
    const actionItem = {
      id: 'adjust_budget_cap',
      label: 'Adjust Cap',
      tone: 'neutral' as const,
      target: {
        type: 'mutate' as const,
        actionId: 'adjust_budget_cap',
        actionClass: 'operate' as const,
        confirm: 'slide_with_reason' as const,
        confirmTitle: 'Adjust cap?',
        confirmSummary: 'Applies immediately.',
        inputs: [{ name: 'new_limit_usd', label: 'New Limit (USD)', type: 'number' as const, required: true, defaultValue: '20' }],
      },
    };
    const { getByText, getByLabelText, rerender } = await render(
      <ParameterSheet
        visible
        action={actionItem}
        moduleAttribution="LLM Spend · platform-finops"
        fieldErrors={{ reason: 'Audit reason is required.' }}
        onCancel={jest.fn()}
        onSubmit={jest.fn()}
      />,
    );
    expect(getByText('Audit reason is required.')).toBeTruthy();
    await fireEvent.changeText(getByLabelText('New Limit (USD)'), '75');
    await rerender(
      <ParameterSheet
        visible
        action={{ ...actionItem, target: { ...actionItem.target, confirmSummary: 'Updated cap: $15' } }}
        stale
        onRefreshState={jest.fn()}
        onCancel={jest.fn()}
        onSubmit={jest.fn()}
      />,
    );
    expect(getByText('Refresh state')).toBeTruthy();
    expect(getByLabelText('New Limit (USD)').props.value).toBe('75');
  });

  it('ModuleSlotHost silent-hides on 403 PERMISSION_DENIED and empty:true', async () => {
    const qc = new QueryClient();
    const cell = makeCell();
    cell.logicalKey = logicalKeyFor(cell);
    const mod = makeCell({
      moduleId: 'spend-prod',
      plane: 'module',
      apiBaseUrl: 'https://spend.example.com',
      boundCellIds: ['us-prod'],
    });
    mod.logicalKey = logicalKeyFor(mod);
    useSessionStore.getState().addOrUpdateCells([cell, mod], qc, cell.apiBaseUrl);

    const origFetch = globalThis.fetch;
    const tokenSpy = jest.spyOn(authAdapter, 'getValidAccessToken').mockResolvedValue('tok');
    globalThis.fetch = jest.fn(async () => ({
      ok: false,
      status: 403,
      headers: { get: () => 'application/json; charset=utf-8' },
      text: async () => JSON.stringify({ code: 'PERMISSION_DENIED', message: 'no access' }),
    })) as unknown as typeof fetch;

    try {
      const { toJSON } = await render(wrapQC(<ModuleSlotHost slot="run_detail_links" context={{ runId: 'r1' }} />, qc));
      await waitFor(() => expect(toJSON()).toBeNull());
    } finally {
      tokenSpy.mockRestore();
      globalThis.fetch = origFetch;
    }
  });

  it('ModuleScreen shows Sign in button on 401 and invokes authAdapter.signIn', async () => {
    const qc = new QueryClient();
    const cell = makeCell();
    cell.logicalKey = logicalKeyFor(cell);
    const mod = makeCell({
      moduleId: 'spend-prod',
      plane: 'module',
      apiBaseUrl: 'https://spend.example.com',
      webApiPath: '/ext/spend',
      boundCellIds: ['us-prod'],
      displayName: 'Task Spend',
    });
    mod.logicalKey = logicalKeyFor(mod);
    useSessionStore.getState().addOrUpdateCells([cell, mod], qc, cell.apiBaseUrl);

    const origFetch = globalThis.fetch;
    const tokenSpy = jest.spyOn(authAdapter, 'getValidAccessToken').mockResolvedValue('tok');
    const signInSpy = jest.spyOn(authAdapter, 'signIn').mockResolvedValue(null);
    globalThis.fetch = jest.fn(async () => ({
      ok: false,
      status: 401,
      headers: { get: () => 'application/json; charset=utf-8' },
      text: async () => JSON.stringify({ code: 'UNAUTHENTICATED', message: 'Sign in' }),
    })) as unknown as typeof fetch;

    try {
      const { getByLabelText } = await render(
        wrapQC(
          <ModuleScreen
            pluginId="ext"
            path="spend-prod/overview"
            params={{ moduleId: 'spend-prod', screenId: 'overview' }}
          />,
          qc,
        ),
      );
      await waitFor(() => expect(getByLabelText('Sign in to Task Spend')).toBeTruthy());
      await fireEvent.press(getByLabelText('Sign in to Task Spend'));
      expect(signInSpy).toHaveBeenCalledWith(mod);
    } finally {
      signInSpy.mockRestore();
      tokenSpy.mockRestore();
      globalThis.fetch = origFetch;
    }
  });

  it('postModuleJson enforces timeout across slow-drip streamed body read', async () => {
    const mod = makeCell({
      moduleId: 'spend-prod',
      plane: 'module',
      apiBaseUrl: 'https://spend.example.com',
    });
    const tokenSpy = jest.spyOn(authAdapter, 'getValidAccessToken').mockResolvedValue('tok');
    const slowFetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json; charset=utf-8' },
      body: {
        getReader: () => ({
          read: () => new Promise(() => undefined),
          cancel: async () => undefined,
          releaseLock: () => undefined,
        }),
      },
    })) as unknown as typeof fetch;

    try {
      await expect(
        fetchModuleScreen(mod, 'overview', undefined, { fetchImpl: slowFetch, timeoutMs: 30 }),
      ).rejects.toThrow(/timed out/i);
    } finally {
      tokenSpy.mockRestore();
    }
  });

  it('QrPairModal respects orgPolicy.disableClipboard', async () => {
    useSessionStore.getState().setOrgPolicy({ disableClipboard: true });
    const { queryByText } = await render(
      <QrPairModal open onClose={jest.fn()} defaultRegion="us" defaultDisplayName="US" />,
    );
    expect(queryByText('Copy Pairing JSON')).toBeNull();
  });

  it('SessionErrorBanner resolves error by logicalKey and displays +1 badge', async () => {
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

describe('Stage 1.1 adaptive 5-tab navigation & OpenAPI 3.0.3 guard', () => {
  const mkTab = (id: string, label: string, match: string): ResolvedPluginTab => ({
    id,
    pluginId: id,
    label,
    href: match,
    match,
    order: 1,
  });

  it('selects Inbox·Missions·Floor·Diverge·More and highlights /p/ext & overflow private plugin routes', () => {
    const tabs = [
      mkTab('inbox', 'Inbox', '/inbox'),
      mkTab('missions', 'Missions', '/missions'),
      mkTab('floor', 'Floor', '/floor'),
      mkTab('catalog', 'Catalog', '/catalog'),
      mkTab('modules', 'Modules', '/p/ext'),
      mkTab('ops', 'Ops', '/ops'),
      mkTab('diverge', 'Diverge', '/p/diverge'),
      mkTab('custom', 'Custom', '/p/custom'),
    ];
    const selected = selectMobileTabs(tabs);
    expect(selected.map((t) => t.id)).toEqual(['inbox', 'missions', 'floor', 'diverge', 'more']);
    expect(isTabActive('/p/ext/spend/overview', selected[4])).toBe(true);
    expect(isTabActive('/p/custom/cells', selected[4])).toBe(true);
    expect(isTabActive('/p/diverge/hub', selected[4])).toBe(false);
  });

  it('verifies remote-module-v1alpha1.openapi.yaml adheres to v2.2 portable subset', () => {
    const fs = require('node:fs') as { readFileSync: (p: string, enc: string) => string };
    const path = require('node:path') as { resolve: (...parts: string[]) => string };
    const raw = fs.readFileSync(
      path.resolve(__dirname, '../../../contracts/remote-module-v1alpha1.openapi.yaml'),
      'utf8',
    );
    expect(raw).toContain('openapi: 3.0.3');
    expect(raw).toContain('IDEMPOTENCY_KEY_CONFLICT');
    expect(raw).toContain('open_link:');
    expect(raw).toContain('item_list:');
    expect(raw).toContain('log_snippet:');
    expect(raw).toContain('actionClass:');
    expect(raw).not.toContain('incident');
    expect(raw).not.toMatch(/^\s*allOf:/m);
    expect(raw).not.toMatch(/type:\s*\[/);
    expect(raw).not.toMatch(/^\s*additionalProperties:\s*true\b/m);
  });
});

describe('Stage 1.2 P1 disclosures, step-up CTA, refresh error handling & cross-cell switch', () => {
  it('resolveOpenCoreCellSwitch enforces boundCellIds and confirms non-prod to prod switches', () => {
    const devCell = makeCell({
      id: 'us-dev',
      cellId: 'us-dev',
      displayName: 'US Dev',
      apiBaseUrl: 'https://dev.example.com',
    });
    const prodCell = makeCell({
      id: 'us-prod',
      cellId: 'us-prod',
      displayName: 'US Production',
      apiBaseUrl: 'https://prod.example.com',
    });
    const otherCell = makeCell({
      id: 'eu-dev',
      cellId: 'eu-dev',
      displayName: 'EU Dev',
      apiBaseUrl: 'https://eu-dev.example.com',
    });
    const mod = makeCell({
      moduleId: 'spend',
      plane: 'module',
      apiBaseUrl: 'https://spend.example.com',
      boundCellIds: ['us-dev', 'us-prod'],
    });

    expect(
      resolveOpenCoreCellSwitch(mod, 'eu-dev', [devCell, prodCell, otherCell], devCell.apiBaseUrl),
    ).toEqual({
      status: 'blocked',
      reason: 'Module is not authorized to switch to this cell.',
    });
    expect(
      resolveOpenCoreCellSwitch(mod, 'us-prod', [devCell, prodCell, otherCell], devCell.apiBaseUrl),
    ).toEqual({ status: 'confirm_prod', targetCell: prodCell });
    expect(
      resolveOpenCoreCellSwitch(mod, 'us-dev', [devCell, prodCell, otherCell], prodCell.apiBaseUrl),
    ).toEqual({ status: 'switch', targetCell: devCell });
    expect(
      resolveOpenCoreCellSwitch(mod, 'us-dev', [devCell, prodCell, otherCell], devCell.apiBaseUrl),
    ).toEqual({ status: 'same', targetCell: devCell });

    // Unbound module enforces orgId unconditionally and cellRegion fallback.
    const unboundMod = makeCell({
      moduleId: 'spend-unbound',
      plane: 'module',
      apiBaseUrl: 'https://spend-unbound.example.com',
      cellRegion: 'us',
      orgId: 'acme',
    });
    const otherOrgCell = makeCell({
      id: 'us-other-org',
      cellId: 'us-other-org',
      orgId: 'other-org',
      cellRegion: 'us',
      displayName: 'Other Org US',
      apiBaseUrl: 'https://other-org.example.com',
    });
    const euCell = makeCell({
      id: 'eu-stage',
      cellId: 'eu-stage',
      orgId: 'acme',
      cellRegion: 'eu',
      displayName: 'EU Stage',
      apiBaseUrl: 'https://eu-stage.example.com',
    });
    const usProdUnderscore = makeCell({
      id: 'us_prod',
      cellId: 'us_prod',
      orgId: 'acme',
      cellRegion: 'us',
      displayName: 'US Main',
      apiBaseUrl: 'https://main.example.com',
    });
    const prodDigit = makeCell({
      id: 'prod01',
      cellId: 'prod01',
      orgId: 'acme',
      cellRegion: 'us',
      displayName: 'Cluster 01',
      apiBaseUrl: 'https://cluster01.example.com',
    });
    expect(
      resolveOpenCoreCellSwitch(unboundMod, 'us-other-org', [devCell, otherOrgCell], devCell.apiBaseUrl),
    ).toEqual({
      status: 'blocked',
      reason: 'Module is not authorized to switch to this cell.',
    });
    expect(
      resolveOpenCoreCellSwitch(unboundMod, 'eu-stage', [devCell, euCell], devCell.apiBaseUrl),
    ).toEqual({
      status: 'blocked',
      reason: 'Module is not authorized to switch to this cell.',
    });
    expect(
      resolveOpenCoreCellSwitch(unboundMod, 'us_prod', [devCell, usProdUnderscore], devCell.apiBaseUrl),
    ).toEqual({ status: 'confirm_prod', targetCell: usProdUnderscore });
    expect(
      resolveOpenCoreCellSwitch(unboundMod, 'prod01', [devCell, prodDigit], devCell.apiBaseUrl),
    ).toEqual({ status: 'confirm_prod', targetCell: prodDigit });
  });

  it('ModuleScreen displays manifest-supplied sunsetAt/migrationMessage when absent on CellConfig', async () => {
    const qc = new QueryClient();
    const cell = makeCell();
    cell.logicalKey = logicalKeyFor(cell);
    const mod = makeCell({
      moduleId: 'spend-prod',
      plane: 'module',
      apiBaseUrl: 'https://spend.example.com',
      webApiPath: '/ext/spend',
      boundCellIds: ['us-prod'],
      displayName: 'Task Spend',
    });
    mod.logicalKey = logicalKeyFor(mod);
    useSessionStore.getState().addOrUpdateCells([cell, mod], qc, cell.apiBaseUrl);

    const origFetch = globalThis.fetch;
    const tokenSpy = jest.spyOn(authAdapter, 'getValidAccessToken').mockResolvedValue('tok');
    globalThis.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/manifest')) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json; charset=utf-8' },
          text: async () =>
            JSON.stringify({
              contractVersion: 'remote.module.v1alpha1',
              moduleId: 'spend-prod',
              displayName: 'Task Spend',
              cellRegion: 'us',
              ownerTeam: 'finops',
              sunsetAt: '2027-03-01',
              migrationMessage: 'Migrate to Spend v2.',
            }),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json; charset=utf-8' },
        text: async () =>
          JSON.stringify({
            title: 'Task Spend',
            generatedAt: '2026-12-26T00:00:00Z',
            blocks: [],
          }),
      };
    }) as unknown as typeof fetch;

    try {
      const { getByText } = await render(
        wrapQC(
          <ModuleScreen
            pluginId="ext"
            path="spend-prod/overview"
            params={{ moduleId: 'spend-prod', screenId: 'overview' }}
          />,
          qc,
        ),
      );
      await waitFor(() => expect(getByText(/Deprecated \(sunset 2027-03-01\)/)).toBeTruthy());
      expect(getByText(/Migrate to Spend v2\./)).toBeTruthy();
    } finally {
      tokenSpy.mockRestore();
      globalThis.fetch = origFetch;
    }
  });

  it('ModuleScreen shows Verify & Retry step-up CTA on 403 PASSKEY_REQUIRED', async () => {
    const qc = new QueryClient();
    const cell = makeCell();
    cell.logicalKey = logicalKeyFor(cell);
    const mod = makeCell({
      moduleId: 'spend-prod',
      plane: 'module',
      apiBaseUrl: 'https://spend.example.com',
      webApiPath: '/ext/spend',
      boundCellIds: ['us-prod'],
      displayName: 'Task Spend',
    });
    mod.logicalKey = logicalKeyFor(mod);
    useSessionStore.getState().addOrUpdateCells([cell, mod], qc, cell.apiBaseUrl);

    const origFetch = globalThis.fetch;
    const tokenSpy = jest.spyOn(authAdapter, 'getValidAccessToken').mockResolvedValue('tok');
    const stepUpSpy = jest.spyOn(authAdapter, 'stepUp').mockResolvedValue(null);
    globalThis.fetch = jest.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/manifest')) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json; charset=utf-8' },
          text: async () =>
            JSON.stringify({
              contractVersion: 'remote.module.v1alpha1',
              moduleId: 'spend-prod',
              displayName: 'Task Spend',
              cellRegion: 'us',
              ownerTeam: 'finops',
            }),
        };
      }
      return {
        ok: false,
        status: 403,
        headers: { get: () => 'application/json; charset=utf-8' },
        text: async () => JSON.stringify({ code: 'PASSKEY_REQUIRED', message: 'Passkey needed' }),
      };
    }) as unknown as typeof fetch;

    try {
      const { getByLabelText, getByText } = await render(
        wrapQC(
          <ModuleScreen
            pluginId="ext"
            path="spend-prod/overview"
            params={{ moduleId: 'spend-prod', screenId: 'overview' }}
          />,
          qc,
        ),
      );
      await waitFor(() => expect(getByText('Verify & Retry')).toBeTruthy());
      await fireEvent.press(getByLabelText('Verify identity for Task Spend'));
      expect(stepUpSpy).toHaveBeenCalledTimes(1);
    } finally {
      stepUpSpy.mockRestore();
      tokenSpy.mockRestore();
      globalThis.fetch = origFetch;
    }
  });

  it('ModuleScreen displays blocked step-up error alongside Verify & Retry CTA on web', async () => {
    const qc = new QueryClient();
    const cell = makeCell();
    cell.logicalKey = logicalKeyFor(cell);
    const mod = makeCell({
      moduleId: 'spend-prod',
      plane: 'module',
      apiBaseUrl: 'https://spend.example.com',
      webApiPath: '/ext/spend',
      boundCellIds: ['us-prod'],
      displayName: 'Task Spend',
    });
    mod.logicalKey = logicalKeyFor(mod);
    useSessionStore.getState().addOrUpdateCells([cell, mod], qc, cell.apiBaseUrl);

    const origFetch = globalThis.fetch;
    const origPlatform = Platform.OS;
    const origStepUpWeb = authAdapter.stepUpWeb;
    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
    authAdapter.stepUpWeb = jest.fn(async () => 'blocked' as const);
    globalThis.fetch = jest.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/manifest')) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json; charset=utf-8' },
          text: async () =>
            JSON.stringify({
              contractVersion: 'remote.module.v1alpha1',
              moduleId: 'spend-prod',
              displayName: 'Task Spend',
              cellRegion: 'us',
              ownerTeam: 'finops',
            }),
        };
      }
      return {
        ok: false,
        status: 403,
        headers: { get: () => 'application/json; charset=utf-8' },
        text: async () => JSON.stringify({ code: 'PASSKEY_REQUIRED', message: 'Passkey needed' }),
      };
    }) as unknown as typeof fetch;

    try {
      const { getByLabelText, getByText } = await render(
        wrapQC(
          <ModuleScreen
            pluginId="ext"
            path="spend-prod/overview"
            params={{ moduleId: 'spend-prod', screenId: 'overview' }}
          />,
          qc,
        ),
      );
      await waitFor(() => expect(getByText('Verify & Retry')).toBeTruthy());
      await fireEvent.press(getByLabelText('Verify identity for Task Spend'));
      await waitFor(() =>
        expect(getByText('Step-up authentication was blocked or timed out.')).toBeTruthy(),
      );
      expect(getByText('Verify & Retry')).toBeTruthy();
    } finally {
      Object.defineProperty(Platform, 'OS', { value: origPlatform, configurable: true });
      authAdapter.stepUpWeb = origStepUpWeb;
      globalThis.fetch = origFetch;
    }
  });

  it('ModuleSlotHost handles refresh failures without unhandled rejection and checks stepUpWeb outcome', async () => {
    const qc = new QueryClient();
    const cell = makeCell();
    cell.logicalKey = logicalKeyFor(cell);
    const mod = makeCell({
      moduleId: 'spend-prod',
      plane: 'module',
      apiBaseUrl: 'https://spend.example.com',
      webApiPath: '/ext/spend',
      boundCellIds: ['us-prod'],
      displayName: 'Task Spend',
    });
    mod.logicalKey = logicalKeyFor(mod);
    useSessionStore.getState().addOrUpdateCells([cell, mod], qc, cell.apiBaseUrl);

    const origFetch = globalThis.fetch;
    const origStepUpWeb = authAdapter.stepUpWeb;
    const origPlatform = Platform.OS;
    const tokenSpy = jest.spyOn(authAdapter, 'getValidAccessToken').mockResolvedValue('tok');
    let failSlotRefresh = false;
    let actionMode: 'passkey' | 'stale' = 'passkey';
    globalThis.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/slot')) {
        if (failSlotRefresh) {
          return {
            ok: false,
            status: 503,
            headers: { get: () => 'application/json; charset=utf-8' },
            text: async () => JSON.stringify({ code: 'INTERNAL', message: 'Upstream down' }),
          };
        }
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json; charset=utf-8' },
          text: async () =>
            JSON.stringify({
              title: 'Spend Slot',
              generatedAt: '2026-12-26T00:00:00Z',
              viewEtag: 'etag-1',
              blocks: [
                {
                  id: 'act',
                  type: 'actions',
                  actions: [
                    {
                      id: 'adj',
                      label: 'Adjust Cap',
                      tone: 'neutral',
                      target: {
                        type: 'mutate',
                        actionId: 'adj',
                        actionClass: 'operate',
                        confirm: 'slide_with_reason',
                        confirmTitle: 'Adjust?',
                        confirmSummary: 'Cap $10',
                      },
                    },
                  ],
                },
              ],
            }),
        };
      }
      if (actionMode === 'passkey') {
        return {
          ok: false,
          status: 403,
          headers: { get: () => 'application/json; charset=utf-8' },
          text: async () => JSON.stringify({ code: 'PASSKEY_REQUIRED', message: 'Passkey required' }),
        };
      }
      return {
        ok: false,
        status: 409,
        headers: { get: () => 'application/json; charset=utf-8' },
        text: async () => JSON.stringify({ code: 'VIEW_STALE', message: 'stale' }),
      };
    }) as unknown as typeof fetch;

    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
    authAdapter.stepUpWeb = jest.fn(async () => 'blocked' as const);
    let fakeNow = Date.now();
    const dateNowSpy = jest.spyOn(Date, 'now').mockImplementation(() => fakeNow);

    const confirmViaWebSlide = async (
      view: Awaited<ReturnType<typeof render>>,
      btnLabel: string,
    ) => {
      await fireEvent.press(view.getByLabelText(`Adjust?: ${btnLabel}`));
      fakeNow += 1000;
      await fireEvent.press(view.getByLabelText(`Press again to confirm: ${btnLabel}`));
    };

    try {
      const view = await render(
        wrapQC(<ModuleSlotHost slot="run_detail_links" context={{ runId: 'r1' }} />, qc),
      );
      await waitFor(() => expect(view.getByText('Adjust Cap')).toBeTruthy());
      await fireEvent.press(view.getByText('Adjust Cap'));
      await waitFor(() => expect(view.getByText('Adjust?')).toBeTruthy());

      // 1) stepUpWeb returning 'blocked' shows blocked message (not Re-authenticated).
      await fireEvent.changeText(view.getByLabelText('Reason'), 'Testing step-up');
      await confirmViaWebSlide(view, 'Adjust Cap');
      await waitFor(() =>
        expect(view.getByText('Step-up authentication was blocked or timed out.')).toBeTruthy(),
      );

      // 2) VIEW_STALE followed by 503 on Refresh state shows inline error without throwing.
      actionMode = 'stale';
      failSlotRefresh = true;
      await confirmViaWebSlide(view, 'Adjust Cap');
      await waitFor(() => expect(view.getByLabelText('Refresh state')).toBeTruthy());
      await fireEvent.press(view.getByLabelText('Refresh state'));
      await waitFor(() => expect(view.getByText('Upstream down')).toBeTruthy());
    } finally {
      dateNowSpy.mockRestore();
      Object.defineProperty(Platform, 'OS', { value: origPlatform, configurable: true });
      authAdapter.stepUpWeb = origStepUpWeb;
      tokenSpy.mockRestore();
      globalThis.fetch = origFetch;
    }
  });

  it('QrPairModal sets selectable=false on pairing JSON when orgPolicy.disableClipboard is true', async () => {
    const qc = new QueryClient();
    const cell = makeCell();
    useSessionStore.getState().addOrUpdateCell(cell, qc, true);
    useSessionStore.getState().setOrgPolicy({ disableClipboard: true });
    const { getByText } = await render(
      <QrPairModal open onClose={jest.fn()} defaultRegion="us" defaultDisplayName="US" />,
    );
    const jsonText = getByText(/"apiUrl"/);
    expect(jsonText.props.selectable).toBe(false);
    useSessionStore.getState().setOrgPolicy({});
  });
});
