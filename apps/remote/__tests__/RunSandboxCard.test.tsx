import React from 'react';
import { create } from '@bufbuild/protobuf';
import { fireEvent, render } from '@testing-library/react-native';
import { RunSandboxCard } from '@divergedev/remote-plugin-converge/components/RunSandboxCard';
import { GetRunSandboxStatusResponseSchema } from '@divergedev/remote-plugin-converge/gen/converge/v1/studio_pb';

describe('RunSandboxCard', () => {
  it('renders nothing for empty or NotFound sandbox status', async () => {
    const empty = create(GetRunSandboxStatusResponseSchema, {
      workflowId: 'wf-1',
      phase: 'NotFound',
      sandboxName: '',
    });
    const screen = await render(
      <RunSandboxCard
        status={empty}
        logsOpen={false}
        onToggleLogs={jest.fn()}
        lines={[]}
        connected={false}
        truncated={false}
        onClearLogs={jest.fn()}
        onReconnect={jest.fn()}
      />,
    );
    expect(screen.queryByTestId('run-sandbox-card')).toBeNull();
  });

  it('renders metadata, toggles logs, and shows lines + truncation + actions', async () => {
    const onToggleLogs = jest.fn();
    const onClearLogs = jest.fn();
    const onReconnect = jest.fn();
    const status = create(GetRunSandboxStatusResponseSchema, {
      workflowId: 'wf-1',
      runId: 'run-1',
      sandboxName: 'sbx-run-1',
      namespace: 'factory-sandboxes',
      phase: 'Running',
      attempt: 2,
      iteration: 4,
      poolRef: 'factory-sandbox-go',
      costCentsUsd: 125n,
      active: true,
      summary: 'Executing go test',
    });

    const closed = await render(
      <RunSandboxCard
        status={status}
        logsOpen={false}
        onToggleLogs={onToggleLogs}
        lines={[]}
        connected={false}
        truncated={false}
        onClearLogs={onClearLogs}
        onReconnect={onReconnect}
      />,
    );
    expect(closed.getByTestId('run-sandbox-card')).toBeTruthy();
    expect(closed.getByText('RUNNING')).toBeTruthy();
    expect(closed.getByText(/sbx-run-1/)).toBeTruthy();
    expect(closed.getByText(/\$1\.25/)).toBeTruthy();
    expect(closed.getByText('Executing go test')).toBeTruthy();
    await fireEvent.press(closed.getByRole('button', { name: 'Tail sandbox logs' }));
    expect(onToggleLogs).toHaveBeenCalledTimes(1);

    const open = await render(
      <RunSandboxCard
        status={status}
        logsOpen
        onToggleLogs={onToggleLogs}
        lines={[
          { id: 1, line: 'go test ./...', stream: 'stdout' },
          { id: 2, line: '[REDACTED: sensitive content detected]', stream: 'stderr' },
        ]}
        connected
        truncated
        onClearLogs={onClearLogs}
        onReconnect={onReconnect}
      />,
    );
    expect(open.getByTestId('run-sandbox-logs')).toBeTruthy();
    expect(open.getByText('go test ./...')).toBeTruthy();
    expect(open.getByText('[err] [REDACTED: sensitive content detected]')).toBeTruthy();
    expect(open.getByText('Log stream truncated at 64 KiB cap.')).toBeTruthy();
    await fireEvent.press(open.getByRole('button', { name: 'Clear sandbox logs' }));
    await fireEvent.press(open.getByRole('button', { name: 'Reconnect sandbox logs' }));
    expect(onClearLogs).toHaveBeenCalledTimes(1);
    expect(onReconnect).toHaveBeenCalledTimes(1);
  });
});
