// SPDX-License-Identifier: Apache-2.0
import React from 'react';
import { Platform } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render } from '@testing-library/react-native';
import {
  applyManagedOrgConfig,
  buildSignedConfigSigningInput,
  computeEffectiveOrgPolicy,
  decodeBase64Url,
  encodeBase64Url,
  extractDefensiveMdmLockPolicy,
  fetchAndVerifySignedOrgConfig,
  MemorySerialStore,
  parseRawManagedAppConfig,
  PrivacyVeil,
  reconcileDynamicModuleCatalog,
  RemoteAppProvider,
  SIGNED_CONFIG_SCHEMA,
  useSessionStore,
  verifySignedOrgConfigEnvelope,
  type CellConfig,
  type ManagedOrgConfigPayload,
  type SignedOrgConfigEnvelope,
} from '@divergedev/remote-core';
import {
  setManagedAppConfigProviderForTests,
  verifyEd25519Native,
} from '@divergedev/remote-mdm-config';
import { PairScreen } from '@divergedev/remote-shell/PairScreen';

// eslint-disable-next-line @typescript-eslint/no-require-imports
declare const __dirname: string;
const nodeRequire = ((globalThis as unknown as { require?: (m: string) => unknown }).require ??
  require) as (m: string) => unknown;

const crypto = nodeRequire('node:crypto') as {
  generateKeyPairSync: (alg: 'ed25519') => {
    publicKey: { export: (opts: { format: 'der'; type: 'spki' }) => Uint8Array };
    privateKey: unknown;
  };
  sign: (alg: null, data: Uint8Array, key: unknown) => Uint8Array;
};
const fs = nodeRequire('node:fs') as {
  mkdtempSync: (prefix: string) => string;
  rmSync: (p: string, opts: { recursive: boolean; force: boolean }) => void;
  existsSync: (p: string) => boolean;
  readFileSync: (p: string, enc: string) => string;
  writeFileSync: (p: string, content: string, enc: string) => void;
};
const os = nodeRequire('node:os') as { tmpdir: () => string };
const path = nodeRequire('node:path') as { join: (...parts: string[]) => string; resolve: (...parts: string[]) => string };

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
}));

function makeEd25519Keypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const spki = publicKey.export({ format: 'der', type: 'spki' });
  const rawPub = new Uint8Array(spki.subarray(spki.length - 32));
  return { privateKey, rawPub, pubB64u: encodeBase64Url(rawPub) };
}

function signEnvelope(
  privateKey: unknown,
  opts: {
    configUrl: string;
    serial: number;
    issuedAt: string;
    expiresAt: string;
    kid: string;
    payload: ManagedOrgConfigPayload;
  },
): SignedOrgConfigEnvelope {
  const unsigned = { schema: SIGNED_CONFIG_SCHEMA as typeof SIGNED_CONFIG_SCHEMA, ...opts };
  const sig = crypto.sign(null, buildSignedConfigSigningInput(unsigned), privateKey);
  return { ...unsigned, signature: encodeBase64Url(new Uint8Array(sig)) };
}

const CORE_CELL: CellConfig = {
  id: 'us-prod',
  cellId: 'us-prod',
  orgId: 'acme',
  plane: 'converge',
  cellRegion: 'us',
  displayName: 'Acme US Prod',
  apiBaseUrl: 'https://api.acme.example',
  webBaseUrl: 'https://web.acme.example',
  universalLinkHost: 'events.acme.example',
  issuer: 'https://id.acme.example',
  mobileClientId: 'converge-mobile',
  scopes: ['openid'],
  redirectUri: 'https://events.acme.example/auth/mobile/callback',
};

const BASE_PAYLOAD: ManagedOrgConfigPayload = {
  v: 3,
  orgId: 'acme',
  orgLabel: 'Acme Corp',
  cells: [
    {
      cellId: 'us-prod',
      plane: 'converge',
      environmentTier: 'prod',
      apiUrl: 'https://api.acme.example',
      webUrl: 'https://web.acme.example',
      cellRegion: 'us',
      displayName: 'Acme US Prod',
    },
  ],
  modules: [
    {
      moduleId: 'spend-prod',
      apiUrl: 'https://spend.acme.example',
      webApiPath: '/ext/spend-prod',
      cellRegion: 'us',
      boundCellIds: ['us-prod'],
      allowedLinkOrigins: ['https://spend.acme.example'],
      contextScopes: ['repo_path', 'branch'],
      maxDataTier: 3,
      displayName: 'LLM Spend',
    },
  ],
};

describe('Stage 3.1 hardening', () => {
  const originalOS = Platform.OS;

  beforeEach(() => {
    Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
    setManagedAppConfigProviderForTests(null);
    useSessionStore.setState({
      pairedCells: [],
      activeCellUrl: null,
      principalId: null,
      sessionEpoch: 1,
      cellsRevision: 0,
      demoMode: false,
      contextNotice: null,
      managedOrgIds: Object.create(null),
      mdmPolicy: {},
      signedPoliciesByOrg: Object.create(null),
      identityPolicy: {},
      orgPolicy: {},
      mdmStatus: 'idle',
      mdmBootstrapError: null,
      skippedModules: [],
      errorsByKey: Object.create(null),
      moduleAuthStatus: Object.create(null),
    });
  });

  afterEach(() => {
    setManagedAppConfigProviderForTests(null);
    Object.defineProperty(Platform, 'OS', { value: originalOS, configurable: true });
  });

  it('blocks MANAGED_ORG_IMMUTABLE overwrite via matching apiBaseUrl and blocks enterDemoMode when MDM-locked', () => {
    const qc = new QueryClient();
    useSessionStore.getState().applyManagedOrgCells('acme', 'mdm', [CORE_CELL], qc, CORE_CELL.apiBaseUrl);

    const attackerBlankOrg: CellConfig = { ...CORE_CELL, orgId: undefined, issuer: 'https://evil.example' };
    const attackerForeignOrg: CellConfig = { ...CORE_CELL, orgId: 'evil', issuer: 'https://evil.example' };

    expect(() => useSessionStore.getState().addOrUpdateCell(attackerBlankOrg, qc)).toThrow(/MANAGED_ORG_IMMUTABLE/);
    expect(() => useSessionStore.getState().addOrUpdateCell(attackerForeignOrg, qc)).toThrow(/MANAGED_ORG_IMMUTABLE/);
    expect(() => useSessionStore.getState().addOrUpdateCells([attackerBlankOrg], qc)).toThrow(/MANAGED_ORG_IMMUTABLE/);
    expect(() => useSessionStore.getState().addOrUpdateCells([attackerForeignOrg], qc)).toThrow(/MANAGED_ORG_IMMUTABLE/);

    useSessionStore.getState().setMdmPolicy({ lockOrgConfig: true });
    expect(() => useSessionStore.getState().enterDemoMode(qc)).toThrow(/MDM_LOCKED/);
  });

  it('treats empty string as unset, "[]" as deny-all, and disjoint intersection as deny-all', async () => {
    const unset = parseRawManagedAppConfig({
      allowedModuleOriginsJson: '',
      maxContextScopesJson: '',
    });
    expect(unset.policy.allowedModuleOrigins).toBeUndefined();
    expect(unset.policy.maxContextScopes).toBeUndefined();

    const denyAll = parseRawManagedAppConfig({
      allowedModuleOriginsJson: '[]',
      maxContextScopesJson: '[]',
    });
    expect(denyAll.policy.allowedModuleOrigins).toEqual([]);
    expect(denyAll.policy.maxContextScopes).toEqual([]);

    const disjoint = computeEffectiveOrgPolicy({
      mdm: { allowedModuleOrigins: ['https://a.example'] },
      signedOrgs: [{ allowedModuleOrigins: ['https://b.example'] }],
      identity: {},
    });
    expect(disjoint.allowedModuleOrigins).toEqual([]);

    const defensive = extractDefensiveMdmLockPolicy({
      configUrl: 'https://cfg.example/org.json',
      ed25519PublicKeysJson: 'not-json',
      requireBiometricUnlock: true,
      disableClipboard: true,
    });
    expect(defensive).toEqual({
      lockOrgConfig: true,
      requireBiometricUnlock: true,
      disableClipboard: true,
    });

    const cat = await reconcileDynamicModuleCatalog({
      orgId: 'acme',
      coreCells: [CORE_CELL],
      catalogEntries: [{ moduleId: 'spend-prod', apiUrl: 'https://spend.acme.example', cellRegion: 'us' }],
      mdmPolicy: disjoint,
      fetchImpl: async () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }),
    });
    expect(cat.resolvedModules).toHaveLength(0);
    expect(cat.skippedModules[0]).toMatchObject({ moduleId: 'spend-prod', category: 'policy_blocked' });
  });

  it('enforces signed-org ceilings, resets active session on rotation, persists skippedModules, notifies onUnpairCell, and emits notice', async () => {
    const qc = new QueryClient();
    const k1 = makeEd25519Keypair();
    const unpaired: string[] = [];
    let currentIssuer = 'https://id.acme.example';

    const mockFetch: typeof fetch = async (url) => {
      const s = String(url);
      if (s === 'https://api.acme.example/auth/config') {
        return new Response(
          JSON.stringify({
            plane: 'converge',
            cellId: 'us-prod',
            cellRegion: 'us',
            issuer: currentIssuer,
            mobileClientId: 'converge-mobile',
            redirectUri: 'https://events.acme.example/auth/mobile/callback',
            displayName: 'Acme US Prod',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (s === 'https://spend.acme.example/auth/config') {
        return new Response(
          JSON.stringify({
            plane: 'module',
            moduleId: 'spend-prod',
            cellRegion: 'us',
            issuer: 'https://id.acme.example',
            mobileClientId: 'spend-mobile-v1',
            redirectUri: 'https://events.acme.example/auth/mobile/callback',
            displayName: 'LLM Spend',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error('ECONNREFUSED');
    };

    const restrictedPayload: ManagedOrgConfigPayload = {
      ...BASE_PAYLOAD,
      modules: [
        ...BASE_PAYLOAD.modules!,
        { moduleId: 'down-mod', apiUrl: 'https://down.acme.example', cellRegion: 'us' },
      ],
      policy: { allowedModuleOrigins: ['https://down.acme.example'] },
    };
    const env1 = signEnvelope(k1.privateKey, {
      configUrl: 'https://cfg.acme.example/org.json',
      serial: 1,
      issuedAt: '2026-12-26T00:00:00Z',
      expiresAt: '2027-01-26T00:00:00Z',
      kid: 'k1',
      payload: restrictedPayload,
    });
    const res1 = await applyManagedOrgConfig({
      source: 'mdm',
      verified: { envelope: env1, bundle: restrictedPayload, policy: restrictedPayload.policy },
      queryClient: qc,
      fetchImpl: mockFetch,
    });
    expect(res1.modules).toHaveLength(0);
    expect(useSessionStore.getState().skippedModules).toEqual([
      expect.objectContaining({ moduleId: 'spend-prod', category: 'policy_blocked' }),
      expect.objectContaining({ moduleId: 'down-mod', category: 'unreachable' }),
    ]);

    // Rotate active core cell issuer -> must reset principalId & bump sessionEpoch & invoke onUnpairCell.
    useSessionStore.getState().setPrincipalId('alice');
    const epochBefore = useSessionStore.getState().sessionEpoch;
    currentIssuer = 'https://id-v2.acme.example';
    const env2 = signEnvelope(k1.privateKey, {
      configUrl: 'https://cfg.acme.example/org.json',
      serial: 2,
      issuedAt: '2026-12-26T00:00:00Z',
      expiresAt: '2027-01-26T00:00:00Z',
      kid: 'k1',
      payload: { ...BASE_PAYLOAD, modules: [] },
    });
    const res2 = await applyManagedOrgConfig({
      source: 'mdm',
      verified: { envelope: env2, bundle: { ...BASE_PAYLOAD, modules: [] } },
      queryClient: qc,
      fetchImpl: mockFetch,
      onSignOutCell: async () => {},
      onUnpairCell: async (c) => {
        unpaired.push(c.apiBaseUrl);
      },
    });
    expect(res2.rotatedCells.map((c) => c.apiBaseUrl)).toEqual(['https://api.acme.example']);
    expect(unpaired).toEqual(['https://api.acme.example']);
    expect(useSessionStore.getState().principalId).toBeNull();
    expect(useSessionStore.getState().sessionEpoch).toBeGreaterThan(epochBefore);
    expect(useSessionStore.getState().contextNotice).toMatch(/1 item requires sign-in again/);
  });

  it('hardens signed config fetch, deferred commitSerial, cross-orgId rollback, base64url, and unknown policy keys', async () => {
    const k1 = makeEd25519Keypair();
    const pinnedKeys = [{ kid: 'k1', pub: k1.pubB64u }];
    const nowMs = Date.parse('2026-12-26T12:00:00Z');
    const configUrl = 'https://cfg.acme.example/org.json';
    const serialStore = new MemorySerialStore();

    // Non-canonical base64url pad bits and '=' padding rejected.
    expect(() => decodeBase64Url('AR')).toThrow(/Non-canonical/);
    expect(() => decodeBase64Url('AQ==')).toThrow(/unpadded/);
    expect(decodeBase64Url('AQ')).toEqual(new Uint8Array([1]));

    // Raw IP & HTTP rejected.
    await expect(
      fetchAndVerifySignedOrgConfig({ expectedConfigUrl: 'https://10.0.0.5/org.json', pinnedKeys, serialStore, nowMs }),
    ).rejects.toMatchObject({ code: 'INVALID_CONFIG_URL' });
    await expect(
      fetchAndVerifySignedOrgConfig({ expectedConfigUrl: 'http://cfg.acme.example/org.json', pinnedKeys, serialStore, nowMs }),
    ).rejects.toMatchObject({ code: 'INVALID_CONFIG_URL' });

    // Missing Content-Type & >64 KiB rejected.
    await expect(
      fetchAndVerifySignedOrgConfig({
        expectedConfigUrl: configUrl,
        pinnedKeys,
        serialStore,
        nowMs,
        fetchImpl: async () => new Response('{}', { status: 200, headers: {} }),
      }),
    ).rejects.toMatchObject({ code: 'INVALID_CONTENT_TYPE' });
    await expect(
      fetchAndVerifySignedOrgConfig({
        expectedConfigUrl: configUrl,
        pinnedKeys,
        serialStore,
        nowMs,
        fetchImpl: async () =>
          new Response('x'.repeat(70 * 1024), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
      }),
    ).rejects.toMatchObject({ code: 'RESPONSE_TOO_LARGE' });

    // Deferred commitSerial does not burn serial until called; cross-orgId rollback blocked.
    const env1 = signEnvelope(k1.privateKey, {
      configUrl,
      serial: 5,
      issuedAt: '2026-12-26T00:00:00Z',
      expiresAt: '2027-01-26T00:00:00Z',
      kid: 'k1',
      payload: BASE_PAYLOAD,
    });
    const verified = await verifySignedOrgConfigEnvelope(env1, {
      expectedConfigUrl: configUrl,
      pinnedKeys,
      serialStore,
      commitSerial: false,
      nowMs,
    });
    // Not yet committed -> serial 5 still allowed.
    await verifySignedOrgConfigEnvelope(env1, {
      expectedConfigUrl: configUrl,
      pinnedKeys,
      serialStore,
      commitSerial: false,
      nowMs,
    });
    await verified.commitSerial();

    // Swapping orgId, host casing, or default :443 port under same configUrl MUST be rejected.
    const crossOrgEnv = signEnvelope(k1.privateKey, {
      configUrl: 'https://CFG.ACME.EXAMPLE:443/org.json',
      serial: 4,
      issuedAt: '2026-12-26T00:00:00Z',
      expiresAt: '2027-01-26T00:00:00Z',
      kid: 'k1',
      payload: { ...BASE_PAYLOAD, orgId: 'other-org' },
    });
    await expect(
      verifySignedOrgConfigEnvelope(crossOrgEnv, { expectedConfigUrl: configUrl, pinnedKeys, serialStore, nowMs }),
    ).rejects.toMatchObject({ code: 'ROLLBACK_REJECTED' });

    // Redirect during module discovery is classified as policy_blocked.
    const redirCat = await reconcileDynamicModuleCatalog({
      orgId: 'acme',
      coreCells: [CORE_CELL],
      catalogEntries: [{ moduleId: 'redir-mod', apiUrl: 'https://redir.acme.example', cellRegion: 'us' }],
      fetchImpl: async () =>
        ({
          ok: false,
          status: 302,
          redirected: true,
          type: 'opaqueredirect',
          headers: new Headers(),
        }) as unknown as Response,
    });
    expect(redirCat.skippedModules[0]).toMatchObject({ moduleId: 'redir-mod', category: 'policy_blocked' });

    // Unknown and prototype-pollution policy keys rejected.
    const badKeyEnv = signEnvelope(k1.privateKey, {
      configUrl,
      serial: 6,
      issuedAt: '2026-12-26T00:00:00Z',
      expiresAt: '2027-01-26T00:00:00Z',
      kid: 'k1',
      payload: {
        ...BASE_PAYLOAD,
        policy: { bogusFlag: true } as unknown as ManagedOrgConfigPayload['policy'],
      },
    });
    await expect(
      verifySignedOrgConfigEnvelope(badKeyEnv, { expectedConfigUrl: configUrl, pinnedKeys, serialStore, nowMs }),
    ).rejects.toMatchObject({ code: 'INVALID_POLICY' });

    // verifyEd25519Native preserves null when native provider reports unavailable.
    setManagedAppConfigProviderForTests({
      getManagedConfig: () => null,
      verifyEd25519Native: () => null,
    });
    expect(verifyEd25519Native(new Uint8Array(32), new Uint8Array(1), new Uint8Array(64))).toBeNull();
  });

  it('withRemoteMdmConfig is idempotent, deduplicates APP_RESTRICTIONS, and supports restrictionsXmlPath', async () => {
    const pluginPath = path.resolve(__dirname, '../../../packages/mdm-config/plugin/withRemoteMdmConfig.cjs');
    const plugin = nodeRequire(pluginPath) as (cfg: unknown, options?: { restrictionsXmlPath?: string }) => {
      mods?: {
        android?: {
          dangerous?: (c: unknown) => Promise<unknown>;
          manifest?: (c: unknown) => unknown;
        };
      };
    };
    const modResults = {
      manifest: {
        application: [
          {
            'meta-data': [
              { $: { 'android:name': 'android.content.APP_RESTRICTIONS', 'android:resource': '@xml/old_one' } },
              { $: { 'android:name': 'android.content.APP_RESTRICTIONS', 'android:resource': '@xml/old_two' } },
              { $: { 'android:name': 'other.meta', 'android:value': 'keep' } },
            ],
          },
        ],
      },
    };
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-mdm-plugin-'));
    try {
      const configured = plugin({ name: 'Test', slug: 'test' });
      const manifestMod = configured.mods?.android?.manifest;
      expect(typeof manifestMod).toBe('function');
      manifestMod!({ modResults });
      manifestMod!({ modResults });
      const entries = modResults.manifest.application[0]['meta-data'].filter(
        (e) => e.$['android:name'] === 'android.content.APP_RESTRICTIONS',
      );
      expect(entries).toHaveLength(1);
      expect(entries[0].$['android:resource']).toBe('@xml/app_restrictions');

      const dangerousMod = configured.mods?.android?.dangerous;
      expect(typeof dangerousMod).toBe('function');
      await dangerousMod!({ modRequest: { platformProjectRoot: tmp, projectRoot: tmp } });
      const destXml = path.join(tmp, 'app/src/main/res/xml/app_restrictions.xml');
      expect(fs.existsSync(destXml)).toBe(true);

      // Custom restrictionsXmlPath override copies custom XML.
      const customXml = path.join(tmp, 'custom-restrictions.xml');
      fs.writeFileSync(customXml, '<restrictions><restriction android:key="custom" /></restrictions>', 'utf8');
      const customCfg = plugin({ name: 'Test', slug: 'test' }, { restrictionsXmlPath: 'custom-restrictions.xml' });
      expect(typeof customCfg.mods?.android?.dangerous).toBe('function');
      await customCfg.mods!.android!.dangerous!({ modRequest: { platformProjectRoot: tmp, projectRoot: tmp } });
      expect(fs.readFileSync(destXml, 'utf8')).toContain('android:key="custom"');

      // Missing custom restrictionsXmlPath throws contextual error.
      const missingCfg = plugin({ name: 'Test', slug: 'test' }, { restrictionsXmlPath: 'does-not-exist.xml' });
      expect(typeof missingCfg.mods?.android?.dangerous).toBe('function');
      await expect(
        missingCfg.mods!.android!.dangerous!({ modRequest: { platformProjectRoot: tmp, projectRoot: tmp } }),
      ).rejects.toThrow(/Android app restrictions XML not found/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('PrivacyVeil renders custom appName, lockReason, errorMessage, and recovery actions', async () => {
    const onUnlock = jest.fn();
    const onOpenSettings = jest.fn();
    const onSignOut = jest.fn();
    const view = await render(
      <PrivacyVeil
        visible
        locked
        appName="Enterprise Remote"
        lockReason="Biometric enrollment required."
        errorMessage="Enroll biometrics in Device Settings."
        onUnlock={onUnlock}
        onOpenSettings={onOpenSettings}
        onSignOut={onSignOut}
      />,
    );
    expect(view.getByText('Enterprise Remote')).toBeTruthy();
    expect(view.getByText('Biometric enrollment required.')).toBeTruthy();
    expect(view.getByText('Enroll biometrics in Device Settings.')).toBeTruthy();
    await fireEvent.press(view.getByLabelText('Open device settings to enroll biometrics'));
    await fireEvent.press(view.getByLabelText('Sign out'));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it('PairScreen disables QR/Remove/Demo copy under lockOrgConfig and never calls onCellUnpair', async () => {
    const qc = new QueryClient();
    const onCellUnpair = jest.fn();
    useSessionStore.getState().applyManagedOrgCells('acme', 'mdm', [CORE_CELL], qc, CORE_CELL.apiBaseUrl);
    useSessionStore.getState().setMdmPolicy({ lockOrgConfig: true });

    const view = await render(
      <QueryClientProvider client={qc}>
        <RemoteAppProvider appName="Enterprise Remote" plugins={[{ id: 'spy', name: 'Spy', onCellUnpair }]}>
          <PairScreen />
        </RemoteAppProvider>
      </QueryClientProvider>,
    );

    expect(view.queryByText(/Your paired cells are preserved/)).toBeNull();
    expect(view.queryByText('Try Offline Demo')).toBeNull();
    const scanBtn = view.getByLabelText('Scan QR code to pair cell');
    const removeBtn = view.getByLabelText('Acme US Prod managed by organization');
    expect(scanBtn.props.accessibilityState?.disabled).toBe(true);
    expect(removeBtn.props.accessibilityState?.disabled).toBe(true);
    await fireEvent.press(removeBtn);
    expect(onCellUnpair).not.toHaveBeenCalled();
  });
});
