import { resolveOriginFirstDeepLink } from '@divergedev/remote-core/api/deeplink';
import type { CellConfig } from '@divergedev/remote-core/types/cell';

const usCell: CellConfig = {
  id: 'https://api-us.example.com',
  apiBaseUrl: 'https://api-us.example.com',
  webBaseUrl: 'https://studio-us.example.com',
  universalLinkHost: 'events-us.example.com',
  issuer: 'https://idp.example.com',
  mobileClientId: 'converge-mobile',
  scopes: ['openid'],
  redirectUri: 'https://events-us.example.com/auth/mobile/callback',
  cellRegion: 'us',
  displayName: 'US',
};

const euCell: CellConfig = {
  id: 'https://api-eu.example.com',
  apiBaseUrl: 'https://api-eu.example.com',
  webBaseUrl: 'https://studio-eu.example.com',
  universalLinkHost: 'events-eu.example.com',
  issuer: 'https://idp-eu.example.com',
  mobileClientId: 'converge-mobile-eu',
  scopes: ['openid'],
  redirectUri: 'https://events-eu.example.com/auth/mobile/callback',
  cellRegion: 'eu',
  displayName: 'EU',
};

describe('origin-first deep-link routing', () => {
  it('routes matching EU origin to EU cell before resolving target ID', () => {
    const res = resolveOriginFirstDeepLink('https://events-eu.example.com/ui/missions/m-42', [usCell, euCell]);
    expect(res).toEqual({
      ok: true,
      cell: euCell,
      targetPath: '/missions/m-42',
    });
  });

  it('supports /u/ aliases and run workbench links', () => {
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/u/runs/wf-99', [usCell])).toEqual({
      ok: true,
      cell: usCell,
      targetPath: '/runs/wf-99',
    });
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/ui/incidents/inc-7', [usCell])).toEqual({
      ok: true,
      cell: usCell,
      targetPath: '/incidents/inc-7',
    });
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/u/incidents/inc-42', [usCell])).toEqual({
      ok: true,
      cell: usCell,
      targetPath: '/incidents/inc-42',
    });
    expect(resolveOriginFirstDeepLink('https://studio-us.example.com/ui/ops', [usCell])).toEqual({
      ok: true,
      cell: usCell,
      targetPath: '/(tabs)/ops',
    });
  });

  it('rejects unknown origins, HTTP, traversal, and multi-segment paths', () => {
    expect(resolveOriginFirstDeepLink('https://evil.example.com/ui/missions/m-1', [usCell]).ok).toBe(false);
    expect(resolveOriginFirstDeepLink('http://events-us.example.com/ui/inbox', [usCell]).ok).toBe(false);
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/ui/missions/../ops', [usCell]).ok).toBe(false);
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/ui//evil.com', [usCell]).ok).toBe(false);
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/ui/missions/a/b', [usCell]).ok).toBe(false);
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/ui/incidents/../ops', [usCell]).ok).toBe(false);
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/ui/incidents/a/b', [usCell]).ok).toBe(false);
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/ui/incidents/bad.id', [usCell]).ok).toBe(false);
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/ui/incidents/bad%2eid', [usCell]).ok).toBe(false);
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/ui/incidents/inc-%', [usCell]).ok).toBe(false);
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/ui/incidents/a%2fb', [usCell]).ok).toBe(false);
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/ui/incidents/', [usCell]).ok).toBe(false);
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/auth/mobile/callback?code=abc', [usCell]).ok).toBe(false);
  });

  it('supports /p/<pluginId>/<subpath...> with bounded sanitized query params and excludes module cells', () => {
    const res = resolveOriginFirstDeepLink(
      'https://events-us.example.com/p/diverge/envs/team-a?tab=logs&note=ok%E2%80%AE',
      [usCell],
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.targetPath).toBe('/p/diverge/envs/team-a');
      expect(Object.getPrototypeOf(res.params)).toBeNull();
      expect(res.params?.tab).toBe('logs');
      expect(res.params?.note).toBe('ok');
    }

    // Traversal, dots, single-segment /p/<id>, forbidden keys (case-insensitive), >8 keys, oversized value, DLP match rejected.
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/p/diverge', [usCell]).ok).toBe(false);
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/p/bad_id/sub', [usCell]).ok).toBe(false);
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/p/diverge/a.b', [usCell]).ok).toBe(false);
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/p/diverge/a?pluginId=evil', [usCell]).ok).toBe(false);
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/p/diverge/a?pluginid=evil', [usCell]).ok).toBe(false);
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/p/diverge/a?PLUGINID=evil', [usCell]).ok).toBe(false);
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/p/diverge/a?Path=evil', [usCell]).ok).toBe(false);
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/p/diverge/a?__internalFoo=1', [usCell]).ok).toBe(false);
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/p/diverge/a?__PROTO__=pollute', [usCell]).ok).toBe(false);
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/p/diverge/a?cell=evil', [usCell]).ok).toBe(false);
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/p/diverge/a?targetUnverified=0', [usCell]).ok).toBe(false);
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/p/diverge/a?id=override', [usCell]).ok).toBe(false);
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/ui/missions/m%00bad', [usCell]).ok).toBe(false);
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/ui/incidents/i%E2%80%AEbad', [usCell]).ok).toBe(false);
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/p/diverge/a?k=1&b=2&c=3&d=4&e=5&f=6&g=7&h=8&i=9', [usCell]).ok).toBe(false);
    expect(resolveOriginFirstDeepLink(`https://events-us.example.com/p/diverge/a?k=${'x'.repeat(129)}`, [usCell]).ok).toBe(false);
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/p/diverge/a?k=123-45-6789', [usCell]).ok).toBe(false);

    // Ambiguous universalLinkHost shared by two cells must be rejected.
    const dupHostCell: CellConfig = {
      ...euCell,
      universalLinkHost: usCell.universalLinkHost,
    };
    expect(resolveOriginFirstDeepLink('https://events-us.example.com/ui/inbox', [usCell, dupHostCell]).ok).toBe(false);

    // Module plane cells must never match Universal Links.
    const moduleCell: CellConfig = {
      ...usCell,
      id: 'https://module.example.com',
      plane: 'module',
      apiBaseUrl: 'https://module.example.com',
      webBaseUrl: 'https://module.example.com',
      universalLinkHost: 'module.example.com',
    };
    expect(resolveOriginFirstDeepLink('https://module.example.com/ui/inbox', [moduleCell]).ok).toBe(false);
  });
});
