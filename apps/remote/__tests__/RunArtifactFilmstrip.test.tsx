import React from 'react';
import { create } from '@bufbuild/protobuf';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, renderHook, waitFor } from '@testing-library/react-native';
import { useSessionStore } from '@divergedev/remote-core';
import {
  ArtifactFilmstrip,
  groupArtifactSummaries,
  selectDefaultArtifacts,
} from '@divergedev/remote-plugin-converge/components/ArtifactFilmstrip';
import {
  MAX_DECODED_ARTIFACT_FRAMES,
  RUN_ARTIFACT_GC_TIME_MS,
  RUN_ARTIFACT_STALE_TIME_MS,
  createArtifactFrameLru,
  useRunArtifact,
} from '@divergedev/remote-plugin-converge/api/queries';
import {
  RunArtifactSchema,
  RunArtifactSummarySchema,
  type RunArtifact,
} from '@divergedev/remote-plugin-converge/gen/converge/v1/studio_pb';

const mockGetRunArtifact = jest.fn();

jest.mock('@connectrpc/connect', () => {
  const actual = jest.requireActual('@connectrpc/connect');
  return {
    ...actual,
    createClient: () => ({
      getRunArtifact: (...args: unknown[]) => mockGetRunArtifact(...args),
    }),
  };
});

jest.mock('@divergedev/remote-core', () => {
  const actual = jest.requireActual('@divergedev/remote-core');
  return {
    ...actual,
    createConvergeTransport: () => ({}),
  };
});

function makeSummary(overrides: Partial<{
  artifactId: string;
  name: string;
  contentType: string;
  kind: string;
  scenarioId: string;
  stepIndex: number;
  sizeBytes: bigint;
}>) {
  return create(RunArtifactSummarySchema, {
    artifactId: overrides.artifactId ?? 'art-1',
    name: overrides.name ?? 'frame.webp',
    contentType: overrides.contentType ?? 'image/webp',
    sha256: 'abc123',
    sizeBytes: overrides.sizeBytes ?? 2048n,
    kind: overrides.kind ?? 'preview_keyframe',
    scenarioId: overrides.scenarioId ?? 'checkout',
    stepIndex: overrides.stepIndex ?? 0,
  });
}

describe('ArtifactFilmstrip', () => {
  it('groups by scenarioId and orders items by stepIndex then artifactId', () => {
    const items = [
      makeSummary({ artifactId: 'c-2', scenarioId: 'checkout', stepIndex: 2 }),
      makeSummary({ artifactId: 'd-0', scenarioId: '', kind: 'design_spec', stepIndex: 0 }),
      makeSummary({ artifactId: 'c-0-b', scenarioId: 'checkout', stepIndex: 0 }),
      makeSummary({ artifactId: 'c-0-a', scenarioId: 'checkout', stepIndex: 0 }),
      makeSummary({ artifactId: 'a-1', scenarioId: 'auth', stepIndex: 1 }),
    ];

    const groups = groupArtifactSummaries(items);
    expect(groups.map((g) => g.label)).toEqual(['General', 'auth', 'checkout']);
    expect(groups[2].items.map((i) => i.artifactId)).toEqual(['c-0-a', 'c-0-b', 'c-2']);

    expect(selectDefaultArtifacts(items)).toEqual({
      previewId: 'a-1',
      designId: 'd-0',
    });
  });

  it('renders grouped cards and routes design_spec vs preview selection', async () => {
    const onSelect = jest.fn();
    const items = [
      makeSummary({ artifactId: 'step-1', name: 'after.webp', scenarioId: 'login', stepIndex: 1 }),
      makeSummary({ artifactId: 'step-0', name: 'before.webp', scenarioId: 'login', stepIndex: 0 }),
      makeSummary({
        artifactId: 'spec-1',
        name: 'spec.png',
        contentType: 'image/png',
        kind: 'design_spec',
        scenarioId: '',
        stepIndex: 0,
      }),
    ];

    const rendered = await render(
      <ArtifactFilmstrip
        artifacts={items}
        selectedPreviewId="step-0"
        selectedDesignId="spec-1"
        onSelectArtifact={onSelect}
      />,
    );

    expect(rendered.getByText('General (1)')).toBeTruthy();
    expect(rendered.getByText('login (2)')).toBeTruthy();

    await fireEvent.press(rendered.getByText('after.webp'));
    expect(onSelect).toHaveBeenCalledWith('preview', 'step-1');

    await fireEvent.press(rendered.getByText('spec.png'));
    expect(onSelect).toHaveBeenCalledWith('design', 'spec-1');
  });
});

const CONVERGE_CELL = {
  id: 'https://converge-api.example.com',
  plane: 'converge' as const,
  apiBaseUrl: 'https://converge-api.example.com',
  webBaseUrl: 'https://converge.example.com',
  universalLinkHost: 'events.example.com',
  issuer: 'https://id.example.com',
  mobileClientId: 'converge-mobile',
  scopes: ['openid'],
  redirectUri: 'https://events.example.com/auth/mobile/callback',
  cellRegion: 'us',
  displayName: 'Converge US',
};

describe('useRunArtifact RAM bounds', () => {
  beforeEach(() => {
    useSessionStore.setState({
      pairedCells: [CONVERGE_CELL],
      activeCellUrl: CONVERGE_CELL.apiBaseUrl,
      sessionEpoch: 1,
      demoMode: false,
      lastError: null,
    });
    mockGetRunArtifact.mockReset();
    mockGetRunArtifact.mockImplementation(async ({ workflowId, artifactId }: { workflowId: string; artifactId: string }) => ({
      artifact: create(RunArtifactSchema, {
        workflowId,
        artifactId,
        name: `${artifactId}.webp`,
        contentType: 'image/webp',
        sha256: `sha-${artifactId}`,
        data: new Uint8Array([82, 73, 70, 70]),
      }),
    }));
  });

  it('enforces LRU eviction strictly at 8 frames', () => {
    const lru = createArtifactFrameLru(MAX_DECODED_ARTIFACT_FRAMES);
    for (let i = 1; i <= 8; i += 1) {
      expect(lru.touch(`f${i}`)).toEqual([]);
    }
    expect(lru.size).toBe(8);
    // Re-touch f1 so f2 becomes least recently used.
    expect(lru.touch('f1')).toEqual([]);
    expect(lru.touch('f9')).toEqual(['f2']);
    expect(lru.size).toBe(8);
    expect(lru.keys()).toEqual(['f3', 'f4', 'f5', 'f6', 'f7', 'f8', 'f1', 'f9']);
  });

  it('sets staleTime=Infinity, gcTime=30s, retry=0, skips fetch when disabled, evicts past 8, and clears on unmount', async () => {
    const qc = new QueryClient({
      defaultOptions: {
        queries: { staleTime: 10_000, gcTime: 5 * 60_000, retry: 1 },
      },
    });
    const removeSpy = jest.spyOn(qc, 'removeQueries');
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    );

    const { rerender, unmount } = await renderHook(
      ({ artifactId, enabled }: { artifactId: string; enabled: boolean }) =>
        useRunArtifact('wf-lru-1', artifactId, enabled),
      { wrapper, initialProps: { artifactId: 'f1', enabled: false } },
    );

    // Lazy-fetch invariant: nothing fetched while disabled.
    expect(mockGetRunArtifact).not.toHaveBeenCalled();

    // Fetch 10 distinct frames.
    const prefix = [CONVERGE_CELL.apiBaseUrl, 1] as const;
    for (let i = 1; i <= 10; i += 1) {
      await act(async () => {
        await rerender({ artifactId: `f${i}`, enabled: true });
      });
      await waitFor(() => {
        const entry = qc.getQueryCache().find({ queryKey: ['runArtifact', ...prefix, 'wf-lru-1', `f${i}`] });
        expect((entry?.state.data as RunArtifact | undefined)?.artifactId).toBe(`f${i}`);
      });
    }

    // Verify TanStack Query options override global 5m gcTime / retry=1 / staleTime=10s.
    const latestEntry = qc.getQueryCache().find({
      queryKey: ['runArtifact', ...prefix, 'wf-lru-1', 'f10'],
    });
    const opts = latestEntry?.options as { staleTime?: number; gcTime?: number; retry?: number };
    expect(opts.staleTime).toBe(RUN_ARTIFACT_STALE_TIME_MS);
    expect(opts.staleTime).toBe(Number.POSITIVE_INFINITY);
    expect(opts.gcTime).toBe(RUN_ARTIFACT_GC_TIME_MS);
    expect(opts.gcTime).toBe(30_000);
    expect(opts.retry).toBe(0);

    // LRU evicted f1 and f2; at most 8 decoded frames remain in cache.
    const retained = qc.getQueryCache().findAll({ queryKey: ['runArtifact', ...prefix, 'wf-lru-1'] });
    expect(retained).toHaveLength(8);
    expect(retained.map((q) => q.queryKey[4])).toEqual(['f3', 'f4', 'f5', 'f6', 'f7', 'f8', 'f9', 'f10']);

    // Unmount explicitly removes the workflow's runArtifact queries from cache.
    await act(async () => {
      unmount();
    });
    expect(removeSpy).toHaveBeenCalledWith({
      queryKey: ['runArtifact', ...prefix, 'wf-lru-1'],
    });
    expect(qc.getQueryCache().findAll({ queryKey: ['runArtifact', ...prefix, 'wf-lru-1'] })).toHaveLength(0);
    qc.clear();
  });
});
