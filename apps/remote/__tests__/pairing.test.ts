import {
  MAX_PAIRING_BUNDLE_CELLS,
  MAX_PAIRING_PAYLOAD_CHARS,
  buildPairingBundlePayload,
  discoverCellConfig,
  discoverPairingBundle,
  isPairingBundle,
  isPairingV3Bundle,
  parsePairingInput,
  validateAuthDiscovery,
} from '@divergedev/remote-core/api/pairing';
import { buildPairingBundlePayload as buildFromModal } from '@divergedev/remote-core/components/QrPairModal';

function makeDiscoveryDoc(overrides: Record<string, unknown> = {}) {
  return {
    plane: 'converge',
    issuer: 'https://id.example.com',
    mobileClientId: 'converge-mobile',
    apiBaseUrl: 'https://converge-us.example.com',
    webBaseUrl: 'https://studio-us.example.com',
    redirectUri: 'https://events-us.example.com/auth/mobile/callback',
    universalLinkHost: 'events-us.example.com',
    cellRegion: 'us',
    displayName: 'Converge US',
    ...overrides,
  };
}

describe('pairing & /auth/config validation', () => {
  it('parses valid HTTPS QR JSON payloads (v1 omitted and explicit v: 1)', () => {
    const parsed = parsePairingInput(
      JSON.stringify({
        apiUrl: 'https://api.example.com/',
        webUrl: 'https://studio.example.com',
        region: 'EU',
        displayName: 'EU Cell',
      }),
    );
    expect(parsed).toEqual({
      apiUrl: 'https://api.example.com',
      webUrl: 'https://studio.example.com',
      region: 'eu',
      displayName: 'EU Cell',
    });

    const explicitV1 = parsePairingInput(
      JSON.stringify({
        v: 1,
        plane: 'Converge',
        apiUrl: 'https://api.example.com/',
        region: 'US',
      }),
    );
    expect(isPairingBundle(explicitV1)).toBe(false);
    expect(explicitV1).toEqual({
      v: 1,
      plane: 'converge',
      apiUrl: 'https://api.example.com',
      webUrl: undefined,
      region: 'us',
      displayName: undefined,
    });
  });

  it('rejects unsupported versions and oversized payloads', () => {
    expect(() => parsePairingInput(JSON.stringify({ v: 4, apiUrl: 'https://api.example.com' }))).toThrow(
      /Unsupported pairing payload version/i,
    );
    expect(() => parsePairingInput('x'.repeat(MAX_PAIRING_PAYLOAD_CHARS + 1))).toThrow(/maximum length/i);
  });

  it('rejects HTTP URLs in production and allows loopback HTTP only in dev', () => {
    expect(() => parsePairingInput('http://api.example.com')).toThrow(/HTTPS/i);
    expect(() => parsePairingInput('http://127.0.0.1:8080', { isDev: false })).toThrow(/HTTPS/i);
    const devParsed = parsePairingInput('http://127.0.0.1:8080', { isDev: true });
    expect(isPairingBundle(devParsed)).toBe(false);
    expect(isPairingV3Bundle(devParsed)).toBe(false);
    if (!isPairingBundle(devParsed) && !isPairingV3Bundle(devParsed)) {
      expect(devParsed.apiUrl).toBe('http://127.0.0.1:8080');
    }
  });

  it('rejects raw IPv4 and IPv6 addresses in production', () => {
    expect(() => parsePairingInput('https://10.0.0.1')).toThrow(/raw IP/i);
    expect(() => parsePairingInput('https://192.168.1.25')).toThrow(/raw IP/i);
    expect(() => parsePairingInput('https://169.254.169.254')).toThrow(/raw IP/i);
    expect(() => parsePairingInput('https://127.0.0.1:8443', { isDev: false })).toThrow(/raw IP/i);
    expect(() => parsePairingInput('https://[::1]:8443', { isDev: false })).toThrow(/raw IP/i);
    expect(() => parsePairingInput('https://[2001:db8::1]')).toThrow(/raw IP/i);
    expect(() => parsePairingInput('https://0x7f000001')).toThrow(/raw IP/i);
    expect(() => parsePairingInput('https://2130706433')).toThrow(/raw IP/i);
  });

  it('rejects embedded credentials and query/fragment secrets', () => {
    expect(() => parsePairingInput('https://user:pass@api.example.com')).toThrow(/credentials/i);
    expect(() => parsePairingInput('https://api.example.com?token=secret')).toThrow(/query/i);
    expect(() => parsePairingInput('https://api.example.com#secret')).toThrow(/fragment/i);
  });

  it('rejects embedded secrets, unexpected keys, and prototype pollution keys in v1 and v2', () => {
    expect(() =>
      parsePairingInput(JSON.stringify({ apiUrl: 'https://api.example.com', token: 'shh' })),
    ).toThrow(/sensitive key/i);
    expect(() =>
      parsePairingInput(JSON.stringify({ apiUrl: 'https://api.example.com', clientSecret: 'shh' })),
    ).toThrow(/sensitive key/i);
    expect(() =>
      parsePairingInput(JSON.stringify({ apiUrl: 'https://api.example.com', extraField: 'nope' })),
    ).toThrow(/unexpected key/i);
    expect(() =>
      parsePairingInput('{"apiUrl":"https://api.example.com","__proto__":{"polluted":true}}'),
    ).toThrow(/disallowed key/i);
    expect(() =>
      parsePairingInput(
        JSON.stringify({
          v: 2,
          accessToken: 'leak',
          cells: [{ plane: 'converge', apiUrl: 'https://api.example.com' }],
        }),
      ),
    ).toThrow(/sensitive key/i);
    expect(() =>
      parsePairingInput(
        JSON.stringify({
          v: 2,
          cells: [{ plane: 'converge', apiUrl: 'https://api.example.com', apiKey: 'leak' }],
        }),
      ),
    ).toThrow(/sensitive key/i);
  });

  it('builds and parses valid v2 multi-plane bundles and re-exports builder from QrPairModal', () => {
    expect(buildFromModal).toBe(buildPairingBundlePayload);
    const raw = buildPairingBundlePayload(
      [
        {
          plane: 'Converge',
          apiUrl: 'https://converge-us.example.com/',
          webUrl: 'https://studio-us.example.com/',
          region: 'US',
        },
        {
          plane: 'Converge',
          apiUrl: 'https://converge-eu.example.com',
          region: 'EU',
        },
        {
          plane: 'Diverge',
          apiUrl: 'https://diverge-us.example.com',
          region: 'US',
        },
      ],
      'Acme Engineering',
    );
    const parsed = parsePairingInput(raw);
    expect(isPairingBundle(parsed)).toBe(true);
    if (isPairingBundle(parsed)) {
      expect(parsed).toEqual({
        v: 2,
        orgLabel: 'Acme Engineering',
        cells: [
          {
            plane: 'converge',
            apiUrl: 'https://converge-us.example.com',
            webUrl: 'https://studio-us.example.com',
            region: 'us',
          },
          {
            plane: 'converge',
            apiUrl: 'https://converge-eu.example.com',
            region: 'eu',
          },
          {
            plane: 'diverge',
            apiUrl: 'https://diverge-us.example.com',
            region: 'us',
          },
        ],
      });
    }
  });

  it('rejects empty, oversized, duplicate-origin, duplicate-plane-region, and unsafe v2 bundles', () => {
    expect(() => parsePairingInput(JSON.stringify({ v: 2, cells: [] }))).toThrow(/non-empty/i);
    const tooMany = Array.from({ length: MAX_PAIRING_BUNDLE_CELLS + 1 }, (_, i) => ({
      plane: 'converge',
      apiUrl: `https://cell-${i}.example.com`,
      region: `r${i}`,
    }));
    expect(() => parsePairingInput(JSON.stringify({ v: 2, cells: tooMany }))).toThrow(/maximum of 8/i);
    expect(() =>
      buildPairingBundlePayload([
        { plane: 'converge', apiUrl: 'https://dup.example.com', region: 'us' },
        { plane: 'diverge', apiUrl: 'https://DUP.EXAMPLE.COM/', region: 'us' },
      ]),
    ).toThrow(/duplicate origin/i);
    expect(() =>
      buildPairingBundlePayload([
        { plane: 'converge', apiUrl: 'https://c1.example.com', region: 'US' },
        { plane: 'CONVERGE', apiUrl: 'https://c2.example.com', region: 'us' },
      ]),
    ).toThrow(/duplicate plane\/region/i);
    expect(() =>
      buildPairingBundlePayload([
        { plane: 'converge', apiUrl: 'http://c1.example.com', region: 'us' },
      ]),
    ).toThrow(/HTTPS/i);
    expect(() =>
      buildPairingBundlePayload([
        { plane: 'converge', apiUrl: 'https://c1.example.com', webUrl: 'https://10.0.0.2', region: 'us' },
      ]),
    ).toThrow(/raw IP/i);
    expect(() =>
      buildPairingBundlePayload([
        { plane: 'converge', apiUrl: 'https://user:pass@c1.example.com', region: 'us' },
      ]),
    ).toThrow(/credentials/i);
  });

  it('rejects loopback redirectUri and sensitive keys in production auth discovery', () => {
    expect(() =>
      validateAuthDiscovery(
        {
          issuer: 'https://idp.example.com',
          mobileClientId: 'converge-mobile',
          redirectUri: 'http://127.0.0.1/callback',
        },
        'https://api.example.com',
        { isDev: false },
      ),
    ).toThrow(/HTTPS|loopback/i);

    expect(() =>
      validateAuthDiscovery(
        {
          issuer: 'https://idp.example.com',
          mobileClientId: 'converge-mobile',
          redirectUri: 'https://127.0.0.1/callback',
        },
        'https://api.example.com',
        { isDev: false },
      ),
    ).toThrow(/loopback/i);

    expect(() =>
      validateAuthDiscovery(
        {
          issuer: 'https://idp.example.com',
          mobileClientId: 'converge-mobile',
          redirectUri: 'https://events.example.com/callback',
          clientSecret: 'never-allowed',
        } as unknown as Parameters<typeof validateAuthDiscovery>[0],
        'https://api.example.com',
      ),
    ).toThrow(/sensitive key/i);
  });

  it('validates complete production auth discovery document', () => {
    const cfg = validateAuthDiscovery(
      {
        issuer: 'https://idp.example.com',
        mobileClientId: 'converge-mobile',
        redirectUri: 'https://events.example.com/auth/mobile/callback',
        cellRegion: 'us',
        displayName: 'US Dev',
      },
      'https://api.example.com',
    );
    expect(cfg.apiBaseUrl).toBe('https://api.example.com');
    expect(cfg.universalLinkHost).toBe('events.example.com');
    expect(cfg.scopes).toEqual(['openid', 'profile', 'email', 'offline_access']);
  });
});

describe('discoverPairingBundle atomic parallel discovery', () => {
  const bundleJson = buildPairingBundlePayload(
    [
      { plane: 'converge', apiUrl: 'https://converge-us.example.com', region: 'us' },
      { plane: 'converge', apiUrl: 'https://converge-eu.example.com', region: 'eu' },
      { plane: 'diverge', apiUrl: 'https://diverge-us.example.com', region: 'us' },
    ],
    'Example Org',
  );

  it('discovers all cells in parallel with strict fetch flags and distinct configs', async () => {
    const seenCalls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchMock = jest.fn(async (url: string, init?: RequestInit) => {
      seenCalls.push({ url, init });
      if (url.startsWith('https://converge-us.example.com/')) {
        return {
          ok: true,
          status: 200,
          redirected: false,
          url,
          json: async () => makeDiscoveryDoc(),
        } as unknown as Response;
      }
      if (url.startsWith('https://converge-eu.example.com/')) {
        return {
          ok: true,
          status: 200,
          redirected: false,
          url,
          json: async () =>
            makeDiscoveryDoc({
              issuer: 'https://id-eu.example.com',
              mobileClientId: 'converge-mobile-eu',
              apiBaseUrl: 'https://converge-eu.example.com',
              webBaseUrl: 'https://studio-eu.example.com',
              redirectUri: 'https://events-eu.example.com/auth/mobile/callback',
              universalLinkHost: 'events-eu.example.com',
              cellRegion: 'eu',
              displayName: 'Converge EU',
            }),
        } as unknown as Response;
      }
      return {
        ok: true,
        status: 200,
        redirected: false,
        url,
        json: async () => ({
          plane: 'diverge',
          oidcEnabled: true,
          issuerUrl: 'https://id-diverge.example.com',
          cliClientId: 'diverge-cli-public',
          apiBaseUrl: 'https://diverge-us.example.com',
          cellRegion: 'us',
          displayName: 'Diverge US',
        }),
      } as unknown as Response;
    }) as unknown as typeof fetch;

    const discovered = await discoverPairingBundle(bundleJson, fetchMock);
    expect(discovered.v).toBe(2);
    expect(discovered.orgLabel).toBe('Example Org');
    expect(discovered.cells).toHaveLength(3);
    expect(discovered.cells.map((c) => c.mobileClientId)).toEqual([
      'converge-mobile',
      'converge-mobile-eu',
      'diverge-cli-public',
    ]);
    expect(discovered.cells.map((c) => c.issuer)).toEqual([
      'https://id.example.com',
      'https://id-eu.example.com',
      'https://id-diverge.example.com',
    ]);

    expect(seenCalls).toHaveLength(3);
    for (const call of seenCalls) {
      expect(call.url.endsWith('/auth/config')).toBe(true);
      expect(call.init?.method).toBe('GET');
      expect(call.init?.credentials).toBe('omit');
      expect(call.init?.redirect).toBe('error');
      expect(call.init?.signal).toBeDefined();
    }
  });

  it('rejects v2 bundles passed to single-cell discoverCellConfig', async () => {
    await expect(discoverCellConfig(bundleJson, jest.fn() as unknown as typeof fetch)).rejects.toThrow(
      /discoverPairingBundle/,
    );
  });

  it('fails atomically when 1 of 3 cells returns non-2xx', async () => {
    const fetchMock = jest.fn(async (url: string) => {
      if (url.startsWith('https://converge-eu.example.com/')) {
        return { ok: false, status: 503, redirected: false, url } as unknown as Response;
      }
      return {
        ok: true,
        status: 200,
        redirected: false,
        url,
        json: async () =>
          url.includes('diverge')
            ? {
                plane: 'diverge',
                oidcEnabled: true,
                issuerUrl: 'https://id.example.com',
                cliClientId: 'diverge-cli',
                apiBaseUrl: 'https://diverge-us.example.com',
                cellRegion: 'us',
              }
            : makeDiscoveryDoc(),
      } as unknown as Response;
    }) as unknown as typeof fetch;

    await expect(discoverPairingBundle(bundleJson, fetchMock)).rejects.toThrow(/503/);
  });

  it('fails atomically when 1 of 3 cells redirects or mismatches response origin', async () => {
    const redirectedFetch = jest.fn(async (url: string) => {
      if (url.startsWith('https://diverge-us.example.com/')) {
        return { ok: true, status: 200, redirected: true, url } as unknown as Response;
      }
      return {
        ok: true,
        status: 200,
        redirected: false,
        url,
        json: async () =>
          makeDiscoveryDoc({
            apiBaseUrl: url.replace('/auth/config', ''),
            cellRegion: url.includes('eu') ? 'eu' : 'us',
          }),
      } as unknown as Response;
    }) as unknown as typeof fetch;

    await expect(discoverPairingBundle(bundleJson, redirectedFetch)).rejects.toThrow(/redirect/i);

    const silentRedirectFetch = jest.fn(async (url: string) => {
      if (url.startsWith('https://converge-eu.example.com/')) {
        return {
          ok: true,
          status: 200,
          redirected: false,
          url: 'https://evil.example.com/auth/config',
          json: async () => makeDiscoveryDoc({ apiBaseUrl: 'https://converge-eu.example.com', cellRegion: 'eu' }),
        } as unknown as Response;
      }
      return {
        ok: true,
        status: 200,
        redirected: false,
        url,
        json: async () =>
          url.includes('diverge')
            ? {
                plane: 'diverge',
                oidcEnabled: true,
                issuerUrl: 'https://id.example.com',
                cliClientId: 'diverge-cli',
                apiBaseUrl: 'https://diverge-us.example.com',
                cellRegion: 'us',
              }
            : makeDiscoveryDoc(),
      } as unknown as Response;
    }) as unknown as typeof fetch;

    await expect(discoverPairingBundle(bundleJson, silentRedirectFetch)).rejects.toThrow(/origin mismatch/i);
  });

  it('fails atomically on apiBaseUrl mismatch, plane mismatch, region mismatch, bad issuer, or duplicate resolved region', async () => {
    const originMismatchFetch = jest.fn(async (url: string) => ({
      ok: true,
      status: 200,
      redirected: false,
      url,
      json: async () =>
        url.includes('converge-eu')
          ? makeDiscoveryDoc({ apiBaseUrl: 'https://spoofed.example.com', cellRegion: 'eu' })
          : url.includes('diverge')
            ? {
                plane: 'diverge',
                oidcEnabled: true,
                issuerUrl: 'https://id.example.com',
                cliClientId: 'diverge-cli',
                apiBaseUrl: 'https://diverge-us.example.com',
                cellRegion: 'us',
              }
            : makeDiscoveryDoc(),
    })) as unknown as typeof fetch;
    await expect(discoverPairingBundle(bundleJson, originMismatchFetch)).rejects.toThrow(/origin mismatch/i);

    const planeMismatchFetch = jest.fn(async (url: string) => ({
      ok: true,
      status: 200,
      redirected: false,
      url,
      json: async () =>
        url.includes('diverge')
          ? makeDiscoveryDoc({ plane: 'converge', apiBaseUrl: 'https://diverge-us.example.com', cellRegion: 'us' })
          : makeDiscoveryDoc({
              apiBaseUrl: url.replace('/auth/config', ''),
              cellRegion: url.includes('eu') ? 'eu' : 'us',
            }),
    })) as unknown as typeof fetch;
    await expect(discoverPairingBundle(bundleJson, planeMismatchFetch)).rejects.toThrow(/plane mismatch/i);

    const regionMismatchFetch = jest.fn(async (url: string) => ({
      ok: true,
      status: 200,
      redirected: false,
      url,
      json: async () =>
        url.includes('converge-eu')
          ? makeDiscoveryDoc({ apiBaseUrl: 'https://converge-eu.example.com', cellRegion: 'ap' })
          : url.includes('diverge')
            ? {
                plane: 'diverge',
                oidcEnabled: true,
                issuerUrl: 'https://id.example.com',
                cliClientId: 'diverge-cli',
                apiBaseUrl: 'https://diverge-us.example.com',
                cellRegion: 'us',
              }
            : makeDiscoveryDoc(),
    })) as unknown as typeof fetch;
    await expect(discoverPairingBundle(bundleJson, regionMismatchFetch)).rejects.toThrow(/region mismatch/i);

    const badIssuerFetch = jest.fn(async (url: string) => ({
      ok: true,
      status: 200,
      redirected: false,
      url,
      json: async () =>
        url.includes('converge-eu')
          ? makeDiscoveryDoc({
              apiBaseUrl: 'https://converge-eu.example.com',
              cellRegion: 'eu',
              issuer: 'https://10.0.0.5',
            })
          : url.includes('diverge')
            ? {
                plane: 'diverge',
                oidcEnabled: true,
                issuerUrl: 'https://id.example.com',
                cliClientId: 'diverge-cli',
                apiBaseUrl: 'https://diverge-us.example.com',
                cellRegion: 'us',
              }
            : makeDiscoveryDoc(),
    })) as unknown as typeof fetch;
    await expect(discoverPairingBundle(bundleJson, badIssuerFetch)).rejects.toThrow(/raw IP/i);

    const omittedRegionBundle = buildPairingBundlePayload([
      { plane: 'converge', apiUrl: 'https://c1.example.com' },
      { plane: 'converge', apiUrl: 'https://c2.example.com' },
    ]);
    const dupResolvedRegionFetch = jest.fn(async (url: string) => ({
      ok: true,
      status: 200,
      redirected: false,
      url,
      json: async () =>
        makeDiscoveryDoc({
          apiBaseUrl: url.replace('/auth/config', ''),
          cellRegion: 'us',
        }),
    })) as unknown as typeof fetch;
    await expect(discoverPairingBundle(omittedRegionBundle, dupResolvedRegionFetch)).rejects.toThrow(
      /duplicate plane\/region/i,
    );
  });

  it('aborts and fails atomically when discovery times out', async () => {
    const hangingFetch = jest.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new Error('Aborted'));
          });
        }),
    ) as unknown as typeof fetch;

    await expect(discoverPairingBundle(bundleJson, hangingFetch, { timeoutMs: 25 })).rejects.toThrow(
      /timed out/i,
    );
  });

  it('retains explicit bundle plane and region when discovery returns blank strings', async () => {
    const blankFieldsFetch = jest.fn(async (url: string) => ({
      ok: true,
      status: 200,
      redirected: false,
      url,
      json: async () =>
        url.includes('diverge')
          ? {
              plane: '   ',
              oidcEnabled: true,
              issuerUrl: 'https://id.example.com',
              cliClientId: 'diverge-cli',
              apiBaseUrl: 'https://diverge-us.example.com',
              cellRegion: '   ',
              displayName: '   ',
            }
          : makeDiscoveryDoc({
              apiBaseUrl: url.replace('/auth/config', ''),
              plane: '   ',
              cellRegion: '   ',
              webBaseUrl: '   ',
              displayName: '   ',
            }),
    })) as unknown as typeof fetch;

    const resolved = await discoverPairingBundle(bundleJson, blankFieldsFetch);
    expect(resolved.cells[0].plane).toBe('converge');
    expect(resolved.cells[0].cellRegion).toBe('us');
    expect(resolved.cells[1].plane).toBe('converge');
    expect(resolved.cells[1].cellRegion).toBe('eu');
    expect(resolved.cells[2].plane).toBe('diverge');
    expect(resolved.cells[2].cellRegion).toBe('us');
  });

  it('treats null optional v1 fields as absent and rejects bidi/C1 controls', () => {
    const v1WithNulls = parsePairingInput(
      JSON.stringify({
        v: 1,
        apiUrl: 'https://api.example.com',
        webUrl: null,
        region: null,
        displayName: null,
        plane: null,
      }),
    );
    expect(v1WithNulls).toEqual({
      v: 1,
      apiUrl: 'https://api.example.com',
      webUrl: undefined,
      region: undefined,
      displayName: undefined,
      plane: undefined,
    });

    expect(() =>
      parsePairingInput(
        JSON.stringify({
          v: 2,
          orgLabel: 'Acme\u202E Corp',
          cells: [{ plane: 'converge', apiUrl: 'https://api.example.com', region: 'us' }],
        }),
      ),
    ).toThrow(/control characters/i);

    expect(() =>
      parsePairingInput(
        JSON.stringify({
          v: 1,
          apiUrl: 'https://api.example.com',
          displayName: 'Lab\u0085Cell',
        }),
      ),
    ).toThrow(/control characters/i);

    expect(() =>
      validateAuthDiscovery(
        makeDiscoveryDoc({ displayName: 'Spoofed\u2067Name' }),
        'https://converge-us.example.com',
      ),
    ).toThrow(/control characters/i);
  });
});
