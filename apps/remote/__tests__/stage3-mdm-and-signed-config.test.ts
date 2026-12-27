// SPDX-License-Identifier: Apache-2.0
// eslint-disable-next-line @typescript-eslint/no-require-imports
const nodeCrypto = (globalThis as unknown as { require?: (m: string) => unknown }).require
  ? (globalThis as unknown as { require: (m: string) => unknown }).require('node:crypto')
  : require('node:crypto');
const crypto = nodeCrypto as {
  generateKeyPairSync: (alg: 'ed25519') => {
    publicKey: { export: (opts: { format: 'der'; type: 'spki' }) => Uint8Array };
    privateKey: unknown;
  };
  sign: (alg: null, data: Uint8Array, key: unknown) => Uint8Array;
};
import { QueryClient } from '@tanstack/react-query';
import {
  applyManagedOrgConfig,
  buildSignedConfigSigningInput,
  computeEffectiveOrgPolicy,
  decodeBase64Url,
  encodeBase64Url,
  MemorySerialStore,
  parsePairingInput,
  parseRawManagedAppConfig,
  reconcileDynamicModuleCatalog,
  SIGNED_CONFIG_SCHEMA,
  SignedConfigError,
  useSessionStore,
  verifyEd25519,
  verifySignedOrgConfigEnvelope,
  type CellConfig,
  type ManagedOrgConfigPayload,
  type SignedOrgConfigEnvelope,
} from '@divergedev/remote-core';

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/\s+/g, '');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function makeEd25519Keypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const spki = publicKey.export({ format: 'der', type: 'spki' });
  // Ed25519 SPKI DER is 12-byte header + 32-byte raw public key.
  const rawPub = new Uint8Array(spki.subarray(spki.length - 32));
  return {
    privateKey,
    rawPub,
    pubB64u: encodeBase64Url(rawPub),
  };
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
  const unsigned = {
    schema: SIGNED_CONFIG_SCHEMA as typeof SIGNED_CONFIG_SCHEMA,
    ...opts,
  };
  const msg = buildSignedConfigSigningInput(unsigned);
  const sig = crypto.sign(null, msg, privateKey);
  return {
    ...unsigned,
    signature: encodeBase64Url(new Uint8Array(sig)),
  };
}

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

describe('Stage 3: pure-TS RFC 8032 Ed25519 verifier', () => {
  it('passes RFC 8032 §7.1 official test vectors 1, 2, and 3', () => {
    // Vector 1: empty message
    const pub1 = hexToBytes('d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a');
    const sig1 = hexToBytes(
      'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155' +
      '5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
    );
    expect(verifyEd25519(pub1, new Uint8Array(0), sig1)).toBe(true);
    expect(verifyEd25519(pub1, new Uint8Array([0x01]), sig1)).toBe(false);

    // Vector 2: 0x72
    const pub2 = hexToBytes('3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c');
    const sig2 = hexToBytes(
      '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da' +
      '085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00',
    );
    expect(verifyEd25519(pub2, hexToBytes('72'), sig2)).toBe(true);

    // Vector 3: 0xaf82
    const pub3 = hexToBytes('fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025');
    const sig3 = hexToBytes(
      '6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac' +
      '18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a',
    );
    expect(verifyEd25519(pub3, hexToBytes('af82'), sig3)).toBe(true);
  });

  it('rejects malleable S >= L signatures and small-order public keys', () => {
    const pub1 = hexToBytes('d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a');
    const sig1 = hexToBytes(
      'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155' +
      '5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
    );
    // Corrupt S to 0xff...ff (>= L).
    const malleable = new Uint8Array(sig1);
    malleable.fill(0xff, 32, 64);
    expect(verifyEd25519(pub1, new Uint8Array(0), malleable)).toBe(false);

    // Identity (order 1) public key: y=1, x=0.
    const identityPub = new Uint8Array(32);
    identityPub[0] = 1;
    expect(verifyEd25519(identityPub, new Uint8Array(0), sig1)).toBe(false);

    // Cross-verify against Node crypto Ed25519 keygen.
    const kp = makeEd25519Keypair();
    const msg = new TextEncoder().encode('stage3-cross-verify');
    const sig = new Uint8Array(crypto.sign(null, msg, kp.privateKey));
    expect(verifyEd25519(kp.rawPub, msg, sig)).toBe(true);
    expect(decodeBase64Url(encodeBase64Url(kp.rawPub))).toEqual(kp.rawPub);
  });
});

describe('Stage 3: signed configUrl envelope, anti-rollback, rotation, and FIPS mode', () => {
  const configUrl = 'https://remote-config.acme.example/org.json';
  const nowMs = Date.parse('2026-12-26T12:00:00Z');
  const issuedAt = '2026-12-26T00:00:00Z';
  const expiresAt = '2027-01-26T00:00:00Z';

  it('verifies valid envelope, supports 2-kid rotation, rejects rollback/expiry/mismatch/stripped sig', async () => {
    const k1 = makeEd25519Keypair();
    const k2 = makeEd25519Keypair();
    const serialStore = new MemorySerialStore();
    const pinnedKeys = [
      { kid: 'k1', pub: k1.pubB64u },
      { kid: 'k2', pub: k2.pubB64u, notAfter: '2027-06-01T00:00:00Z' },
    ];

    const env1 = signEnvelope(k1.privateKey, { configUrl, serial: 1, issuedAt, expiresAt, kid: 'k1', payload: BASE_PAYLOAD });
    const ok1 = await verifySignedOrgConfigEnvelope(env1, { expectedConfigUrl: configUrl, pinnedKeys, serialStore, nowMs });
    expect(ok1.bundle.orgId).toBe('acme');

    // Replay same serial -> ROLLBACK_REJECTED.
    await expect(
      verifySignedOrgConfigEnvelope(env1, { expectedConfigUrl: configUrl, pinnedKeys, serialStore, nowMs }),
    ).rejects.toMatchObject({ code: 'ROLLBACK_REJECTED' });

    // Rotate to k2 with serial 2 -> succeeds.
    const env2 = signEnvelope(k2.privateKey, { configUrl, serial: 2, issuedAt, expiresAt, kid: 'k2', payload: BASE_PAYLOAD });
    const ok2 = await verifySignedOrgConfigEnvelope(env2, { expectedConfigUrl: configUrl, pinnedKeys, serialStore, nowMs });
    expect(ok2.envelope.serial).toBe(2);

    // Stripped signature -> SIGNATURE_REQUIRED.
    await expect(
      verifySignedOrgConfigEnvelope({ ...env2, serial: 3, signature: '' }, { expectedConfigUrl: configUrl, pinnedKeys, serialStore, nowMs }),
    ).rejects.toMatchObject({ code: 'SIGNATURE_REQUIRED' });

    // Mismatched configUrl -> CONFIG_URL_MISMATCH.
    await expect(
      verifySignedOrgConfigEnvelope(env2, { expectedConfigUrl: 'https://evil.example/org.json', pinnedKeys, serialStore, nowMs }),
    ).rejects.toMatchObject({ code: 'CONFIG_URL_MISMATCH' });

    // Expired envelope -> EXPIRED.
    const envExp = signEnvelope(k2.privateKey, {
      configUrl,
      serial: 3,
      issuedAt: '2026-10-01T00:00:00Z',
      expiresAt: '2026-11-01T00:00:00Z',
      kid: 'k2',
      payload: BASE_PAYLOAD,
    });
    await expect(
      verifySignedOrgConfigEnvelope(envExp, { expectedConfigUrl: configUrl, pinnedKeys, serialStore, nowMs }),
    ).rejects.toMatchObject({ code: 'EXPIRED' });

    // Expired signing key notAfter -> KEY_EXPIRED.
    await expect(
      verifySignedOrgConfigEnvelope(
        signEnvelope(k2.privateKey, { configUrl, serial: 3, issuedAt, expiresAt, kid: 'k2', payload: BASE_PAYLOAD }),
        {
          expectedConfigUrl: configUrl,
          pinnedKeys: [{ kid: 'k2', pub: k2.pubB64u, notAfter: '2026-12-01T00:00:00Z' }],
          serialStore,
          nowMs,
        },
      ),
    ).rejects.toMatchObject({ code: 'KEY_EXPIRED' });

    // lockOrgConfig inside signed configUrl payload -> POLICY_FORBIDDEN (OS-MDM-only).
    const badPolicyEnv = signEnvelope(k2.privateKey, {
      configUrl,
      serial: 4,
      issuedAt,
      expiresAt,
      kid: 'k2',
      payload: {
        ...BASE_PAYLOAD,
        policy: { lockOrgConfig: true } as unknown as ManagedOrgConfigPayload['policy'],
      },
    });
    await expect(
      verifySignedOrgConfigEnvelope(badPolicyEnv, { expectedConfigUrl: configUrl, pinnedKeys, serialStore, nowMs }),
    ).rejects.toMatchObject({ code: 'POLICY_FORBIDDEN' });

    // FIPS mode fails closed when nativeVerifier is absent, succeeds when nativeVerifier returns true.
    const env3 = signEnvelope(k2.privateKey, { configUrl, serial: 5, issuedAt, expiresAt, kid: 'k2', payload: BASE_PAYLOAD });
    await expect(
      verifySignedOrgConfigEnvelope(env3, {
        expectedConfigUrl: configUrl,
        pinnedKeys,
        serialStore,
        nowMs,
        requireFipsNativeCrypto: true,
        nativeVerifier: () => null,
      }),
    ).rejects.toBeInstanceOf(SignedConfigError);
    const fipsOk = await verifySignedOrgConfigEnvelope(env3, {
      expectedConfigUrl: configUrl,
      pinnedKeys,
      serialStore,
      nowMs,
      requireFipsNativeCrypto: true,
      nativeVerifier: (pub, msg, sig) => verifyEd25519(pub, msg, sig),
    });
    expect(fipsOk.envelope.serial).toBe(5);
  });
});

describe('Stage 3: MDM policy precedence, immutable orgs, role-filtered catalog & Day-2 revocation', () => {
  beforeEach(() => {
    useSessionStore.setState({
      pairedCells: [],
      activeCellUrl: null,
      principalId: null,
      managedOrgIds: Object.create(null),
      mdmPolicy: {},
      signedPoliciesByOrg: Object.create(null),
      identityPolicy: {},
      orgPolicy: {},
      mdmBootstrapError: null,
      errorsByKey: Object.create(null),
      moduleAuthStatus: Object.create(null),
    });
  });

  it('rejects unsigned QR policy, blocks MDM_LOCKED & MANAGED_ORG_IMMUTABLE, and computes strictest intersection', () => {
    expect(() =>
      parsePairingInput(JSON.stringify({ ...BASE_PAYLOAD, policy: { lockOrgConfig: true } })),
    ).toThrow(/policy/);

    const parsedMdm = parseRawManagedAppConfig({
      configUrl: 'https://remote-config.acme.example/org.json',
      ed25519PublicKeysJson: JSON.stringify([{ kid: 'k1', pub: makeEd25519Keypair().pubB64u }]),
      lockOrgConfig: true,
      disableClipboard: true,
      maxContextScopesJson: JSON.stringify(['repo_path']),
      maxDataTier: 1,
    });
    expect(parsedMdm.policy.lockOrgConfig).toBe(true);

    const eff = computeEffectiveOrgPolicy({
      mdm: parsedMdm.policy,
      signedOrgs: [{ disableExternalLinks: true, maxContextScopes: ['repo_path', 'branch'], maxDataTier: 3 }],
      identity: { requireBiometricUnlock: true },
    });
    expect(eff).toEqual({
      disableClipboard: true,
      disableExternalLinks: true,
      requireBiometricUnlock: true,
      lockOrgConfig: true,
      maxDataTier: 1,
      maxContextScopes: ['repo_path'],
    });

    const qc = new QueryClient();
    useSessionStore.getState().setMdmPolicy({ lockOrgConfig: true });
    const dummyCell: CellConfig = {
      id: 'c1',
      orgId: 'acme',
      plane: 'converge',
      cellRegion: 'us',
      displayName: 'C1',
      apiBaseUrl: 'https://api.acme.example',
      webBaseUrl: 'https://web.acme.example',
      universalLinkHost: 'events.acme.example',
      issuer: 'https://id.acme.example',
      mobileClientId: 'mobile-1',
      scopes: ['openid'],
      redirectUri: 'https://events.acme.example/auth/mobile/callback',
    };
    expect(() => useSessionStore.getState().addOrUpdateCell(dummyCell, qc)).toThrow(/MDM_LOCKED/);

    // Even without global lockOrgConfig, managed orgIds cannot be mutated interactively.
    useSessionStore.getState().setMdmPolicy({ lockOrgConfig: false });
    useSessionStore.getState().applyManagedOrgCells('acme', 'mdm', [dummyCell], qc, dummyCell.apiBaseUrl);
    expect(() => useSessionStore.getState().addOrUpdateCell(dummyCell, qc)).toThrow(/MANAGED_ORG_IMMUTABLE/);
  });

  it('reconciles role-filtered non-atomic catalog with MDM ceilings and silently wipes revoked/rotated tokens', async () => {
    const coreCell: CellConfig = {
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

    const mockFetch: typeof fetch = async (url) => {
      const s = String(url);
      if (s === 'https://api.acme.example/auth/config') {
        return new Response(
          JSON.stringify({
            plane: 'converge',
            cellId: 'us-prod',
            cellRegion: 'us',
            issuer: 'https://id.acme.example',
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
      if (s === 'https://down.acme.example/auth/config') {
        throw new Error('ECONNREFUSED');
      }
      return new Response('not found', { status: 404 });
    };

    const cat = await reconcileDynamicModuleCatalog({
      orgId: 'acme',
      coreCells: [coreCell],
      catalogEntries: [
        {
          moduleId: 'spend-prod',
          apiUrl: 'https://spend.acme.example',
          cellRegion: 'us',
          contextScopes: ['repo_path', 'branch'],
          maxDataTier: 3,
          allowedLinkOrigins: ['https://spend.acme.example', 'https://web.acme.example'],
        },
        {
          moduleId: 'down-mod',
          apiUrl: 'https://down.acme.example',
          cellRegion: 'us',
        },
        {
          moduleId: 'unapproved-mod',
          apiUrl: 'https://rogue.example',
          cellRegion: 'us',
        },
      ],
      mdmPolicy: {
        allowedModuleOrigins: ['https://spend.acme.example', 'https://down.acme.example'],
        maxContextScopes: ['repo_path'],
        maxDataTier: 1,
      },
      sovereignAllowedOrigins: ['https://spend.acme.example', 'https://down.acme.example'],
      fetchImpl: mockFetch,
    });

    expect(cat.resolvedModules).toHaveLength(1);
    expect(cat.resolvedModules[0].contextScopes).toEqual(['repo_path']);
    expect(cat.resolvedModules[0].maxDataTier).toBe(1);
    expect(cat.resolvedModules[0].allowedLinkOrigins).toEqual(['https://spend.acme.example']);
    expect(cat.skippedModules.map((s) => s.moduleId)).toEqual(['down-mod', 'unapproved-mod']);

    // Day-2 silent revocation removes dropped module & wipes its credentials.
    const qc = new QueryClient();
    const wiped: string[] = [];
    const k1 = makeEd25519Keypair();
    const envWithMod = signEnvelope(k1.privateKey, {
      configUrl: 'https://remote-config.acme.example/org.json',
      serial: 1,
      issuedAt: '2026-12-26T00:00:00Z',
      expiresAt: '2027-01-26T00:00:00Z',
      kid: 'k1',
      payload: BASE_PAYLOAD,
    });
    await applyManagedOrgConfig({
      source: 'mdm',
      verified: { envelope: envWithMod, bundle: BASE_PAYLOAD },
      queryClient: qc,
      fetchImpl: mockFetch,
      onSignOutCell: async (c) => {
        wiped.push(c.moduleId ?? c.cellId ?? c.id);
      },
    });
    expect(useSessionStore.getState().pairedCells).toHaveLength(2);

    const payloadWithoutMod: ManagedOrgConfigPayload = { ...BASE_PAYLOAD, modules: [] };
    const envRevoked = signEnvelope(k1.privateKey, {
      configUrl: 'https://remote-config.acme.example/org.json',
      serial: 2,
      issuedAt: '2026-12-26T00:00:00Z',
      expiresAt: '2027-01-26T00:00:00Z',
      kid: 'k1',
      payload: payloadWithoutMod,
    });
    const res = await applyManagedOrgConfig({
      source: 'mdm',
      verified: { envelope: envRevoked, bundle: payloadWithoutMod },
      queryClient: qc,
      fetchImpl: mockFetch,
      onSignOutCell: async (c) => {
        wiped.push(c.moduleId ?? c.cellId ?? c.id);
      },
    });
    expect(res.removedCells.map((c) => c.moduleId)).toEqual(['spend-prod']);
    expect(wiped).toEqual(['spend-prod']);
    expect(useSessionStore.getState().pairedCells).toHaveLength(1);
  });
});
