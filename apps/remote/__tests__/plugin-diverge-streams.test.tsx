import React from 'react';
import { AppState, Text, Pressable, View } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { useSessionStore } from '@divergedev/remote-core';
import {
  useDivergeTaskLogStream,
  useWatchDivergeEnvironments,
} from '@divergedev/remote-plugin-diverge/api/queries';

interface StreamCallOptions {
  signal?: AbortSignal;
  onHeader?: (headers: Headers) => void;
}

const mockWatchEnvironments = jest.fn();
const mockWatchPreviewGroups = jest.fn();
const mockStreamLogs = jest.fn();
const mockStreamTaskLogs = jest.fn();

jest.mock('@connectrpc/connect', () => {
  const actual = jest.requireActual('@connectrpc/connect');
  return {
    ...actual,
    createClient: () => ({
      watchEnvironments: (...args: unknown[]) => mockWatchEnvironments(...args),
      watchPreviewGroups: (...args: unknown[]) => mockWatchPreviewGroups(...args),
      streamLogs: (...args: unknown[]) => mockStreamLogs(...args),
      streamTaskLogs: (...args: unknown[]) => mockStreamTaskLogs(...args),
    }),
  };
});

const DIVERGE_CELL = {
  id: 'https://diverge.example.com',
  plane: 'diverge',
  apiBaseUrl: 'https://diverge.example.com',
  webBaseUrl: 'https://diverge.example.com',
  universalLinkHost: 'diverge.example.com',
  issuer: 'https://id.example.com',
  mobileClientId: 'diverge-cli',
  scopes: ['openid', 'profile', 'email'],
  redirectUri: 'https://diverge.example.com/auth/mobile/callback',
  cellRegion: 'us',
  displayName: 'Diverge US',
};

function WatchHarness() {
  const { connected } = useWatchDivergeEnvironments('team-alpha');
  return <Text testID="watch-status">{connected ? 'CONNECTED' : 'DISCONNECTED'}</Text>;
}

function TaskLogHarness() {
  const { lines, connected, error, reconnect } = useDivergeTaskLogStream('team-alpha', 'task-1');
  return (
    <View>
      <Text testID="task-status">{connected ? 'CONNECTED' : 'DISCONNECTED'}</Text>
      <Text testID="task-error">{error ?? 'NONE'}</Text>
      <Text testID="task-lines">{lines.join('|')}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Reconnect" onPress={reconnect}>
        <Text>Reconnect</Text>
      </Pressable>
    </View>
  );
}

function createDeferredStream<T>() {
  let rejectNext!: (err: unknown) => void;
  let resolveNext!: (res: IteratorResult<T>) => void;
  const queue: IteratorResult<T>[] = [];
  let waiting = false;

  const iterable: AsyncIterable<T> = {
    [Symbol.asyncIterator]() {
      return {
        next() {
          if (queue.length > 0) {
            return Promise.resolve(queue.shift()!);
          }
          waiting = true;
          return new Promise<IteratorResult<T>>((resolve, reject) => {
            resolveNext = (res) => {
              waiting = false;
              resolve(res);
            };
            rejectNext = (err) => {
              waiting = false;
              reject(err);
            };
          });
        },
      };
    },
  };

  return {
    iterable,
    push(value: T) {
      const item: IteratorResult<T> = { value, done: false };
      if (waiting) {
        resolveNext(item);
      } else {
        queue.push(item);
      }
    },
    end() {
      const item: IteratorResult<T> = { value: undefined as unknown as T, done: true };
      if (waiting) {
        resolveNext(item);
      } else {
        queue.push(item);
      }
    },
    fail(err: unknown) {
      if (waiting) {
        rejectNext(err);
      }
    },
  };
}

const originalAppState = AppState.currentState;

beforeEach(() => {
  jest.clearAllMocks();
  AppState.currentState = 'active';
  useSessionStore.setState({
    pairedCells: [],
    activeCellUrl: null,
    principalId: null,
    sessionEpoch: 0,
    lastError: null,
  });
});

afterEach(() => {
  AppState.currentState = originalAppState;
  jest.useRealTimers();
});

describe('Diverge streaming hooks lifecycle', () => {
  it('stays disconnected until onHeader fires and disconnects on clean stream end', async () => {
    const stream = createDeferredStream<{ environment?: unknown }>();
    let capturedOpts: StreamCallOptions | undefined;
    mockWatchEnvironments.mockImplementation((_req: unknown, opts: StreamCallOptions) => {
      capturedOpts = opts;
      return stream.iterable;
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    useSessionStore.getState().addOrUpdateCell(DIVERGE_CELL, qc, true);

    await render(
      <QueryClientProvider client={qc}>
        <WatchHarness />
      </QueryClientProvider>,
    );

    expect(screen.getByTestId('watch-status').props.children).toBe('DISCONNECTED');

    await act(async () => {
      capturedOpts?.onHeader?.(new Headers());
    });
    expect(screen.getByTestId('watch-status').props.children).toBe('CONNECTED');

    await act(async () => {
      stream.end();
    });
    await waitFor(() => {
      expect(screen.getByTestId('watch-status').props.children).toBe('DISCONNECTED');
    });
  });

  it('connects on first frame and ignores stale superseded stream failures', async () => {
    jest.useFakeTimers();
    const first = createDeferredStream<{ chunk: Uint8Array }>();
    const second = createDeferredStream<{ chunk: Uint8Array }>();
    const callOpts: StreamCallOptions[] = [];

    mockStreamTaskLogs
      .mockImplementationOnce((_req: unknown, opts: StreamCallOptions) => {
        callOpts.push(opts);
        return first.iterable;
      })
      .mockImplementationOnce((_req: unknown, opts: StreamCallOptions) => {
        callOpts.push(opts);
        return second.iterable;
      });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    useSessionStore.getState().addOrUpdateCell(DIVERGE_CELL, qc, true);

    await render(
      <QueryClientProvider client={qc}>
        <TaskLogHarness />
      </QueryClientProvider>,
    );

    // Before headers or frames, connected must remain false.
    expect(screen.getByTestId('task-status').props.children).toBe('DISCONNECTED');

    // Trigger reconnect so the first stream is superseded.
    await fireEvent.press(screen.getByLabelText('Reconnect'));
    expect(callOpts.length).toBe(2);
    expect(callOpts[0]?.signal?.aborted).toBe(true);

    // Second stream emits a frame -> flips connected to true and decodes chunk.
    const encoder = new TextEncoder();
    await act(async () => {
      second.push({ chunk: encoder.encode('hello world\n') });
      await Promise.resolve();
    });
    expect(screen.getByTestId('task-status').props.children).toBe('CONNECTED');
    expect(screen.getByTestId('task-lines').props.children).toBe('hello world');

    // Stale first stream rejects late -> must NOT overwrite connected/error or schedule retry.
    await act(async () => {
      first.fail(new Error('stale stream failure'));
      await Promise.resolve();
    });
    await act(async () => {
      jest.advanceTimersByTime(20_000);
      await Promise.resolve();
    });

    expect(screen.getByTestId('task-status').props.children).toBe('CONNECTED');
    expect(screen.getByTestId('task-error').props.children).toBe('NONE');
    expect(mockStreamTaskLogs).toHaveBeenCalledTimes(2);

    await act(async () => {
      second.end();
      await Promise.resolve();
    });
    expect(screen.getByTestId('task-status').props.children).toBe('DISCONNECTED');
  });
});
