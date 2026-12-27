import React from 'react';
import { Text } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import {
  createPluginRegistry,
  PluginRouteHost,
  PluginSlots,
  RemoteAppProvider,
  type RemotePlugin,
} from '@divergedev/remote-core';

const baseCell = {
  id: 'https://api.example.com',
  apiBaseUrl: 'https://api.example.com',
  webBaseUrl: 'https://studio.example.com',
  universalLinkHost: 'events.example.com',
  issuer: 'https://id.example.com',
  mobileClientId: 'mobile-client',
  scopes: ['openid'],
  redirectUri: 'https://events.example.com/auth/mobile/callback',
  cellRegion: 'us',
  displayName: 'US Dev',
};

describe('PluginRegistry & compile-time plugin host', () => {
  it('rejects duplicate or invalid plugin IDs', () => {
    expect(() =>
      createPluginRegistry([
        { id: 'converge', name: 'Converge' },
        { id: 'converge', name: 'Duplicate' },
      ]),
    ).toThrow(/Duplicate plugin id/);

    expect(() => createPluginRegistry([{ id: 'Invalid_ID', name: 'Bad' }])).toThrow(
      /Invalid plugin id/,
    );
  });

  it('orders visible tabs and evaluates isVisible predicates', () => {
    const registry = createPluginRegistry([
      {
        id: 'plugin-b',
        name: 'B',
        tabs: [
          { id: 'second', label: 'Second', href: '/p/plugin-b/home', match: '/p/plugin-b', order: 20 },
          {
            id: 'hidden',
            label: 'Hidden',
            href: '/p/plugin-b/secret',
            match: '/p/plugin-b/secret',
            order: 5,
            isVisible: (ctx) => ctx.activeCell?.plane === 'enterprise',
          },
        ],
      },
      {
        id: 'plugin-a',
        name: 'A',
        tabs: [{ id: 'first', label: 'First', href: '/p/plugin-a/home', match: '/p/plugin-a', order: 10 }],
      },
    ]);

    const ossTabs = registry.getTabs({ activeCell: baseCell, pairedCells: [baseCell], isWeb: false });
    expect(ossTabs.map((t) => t.id)).toEqual(['first', 'second']);

    const entCell = { ...baseCell, plane: 'enterprise' };
    const entTabs = registry.getTabs({ activeCell: entCell, pairedCells: [entCell], isWeb: false });
    expect(entTabs.map((t) => t.id)).toEqual(['hidden', 'first', 'second']);
  });

  it('matches plugin routes with :param extraction and renders fallback for unknown paths', async () => {
    const SamplePlugin: RemotePlugin = {
      id: 'sample',
      name: 'Sample',
      routes: [
        {
          pattern: 'items/:itemId',
          component: ({ params }) => <Text>Item:{params.itemId}</Text>,
        },
      ],
      slots: [
        {
          id: 'sample-link',
          slot: 'run.detail.links',
          order: 10,
          component: ({ context }) => <Text>LinkedRun:{String(context.runId)}</Text>,
        },
      ],
    };

    await render(
      <RemoteAppProvider appName="Test Remote" plugins={[SamplePlugin]}>
        <PluginRouteHost pluginId="sample" path="items/abc-123" />
        <PluginRouteHost pluginId="sample" path="missing" />
        <PluginSlots slot="run.detail.links" context={{ runId: 'wf-99' }} />
      </RemoteAppProvider>,
    );

    expect(screen.getByText('Item:abc-123')).toBeTruthy();
    expect(screen.getByText('Route not found')).toBeTruthy();
    expect(screen.getByText('LinkedRun:wf-99')).toBeTruthy();
  });

  it('returns null instead of throwing URIError for malformed percent-encoding in route params', () => {
    const SamplePlugin: RemotePlugin = {
      id: 'sample',
      name: 'Sample',
      routes: [{ pattern: 'items/:itemId', component: () => null }],
    };
    const registry = createPluginRegistry([SamplePlugin]);
    expect(registry.matchRoute('sample', 'items/%E0%A4%A')).toBeNull();
  });

  it('isolates throwing slot entries via SlotErrorBoundary without crashing siblings', async () => {
    const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const ThrowingComp = () => {
      throw new Error('slot crash');
    };
    const SamplePlugin: RemotePlugin = {
      id: 'sample',
      name: 'Sample',
      slots: [
        { id: 'bad-slot', slot: 'ops.sections', order: 1, component: ThrowingComp },
        {
          id: 'good-slot',
          slot: 'ops.sections',
          order: 2,
          component: () => <Text>HealthySlot</Text>,
        },
      ],
    };

    await render(
      <RemoteAppProvider appName="Test Remote" plugins={[SamplePlugin]}>
        <PluginSlots slot="ops.sections" />
      </RemoteAppProvider>,
    );

    expect(screen.getByText('Section unavailable (bad-slot).')).toBeTruthy();
    expect(screen.getByText('HealthySlot')).toBeTruthy();
    consoleSpy.mockRestore();
  });
});
