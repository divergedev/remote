import { fireEvent, render, waitFor } from '@testing-library/react-native';
import React from 'react';
import NewTaskScreen from '@divergedev/remote-plugin-converge/screens/NewTaskScreen';

const mockSubmitMutateAsync = jest.fn();
const mockOptions: { current: unknown } = { current: null };
const flashAndPro = {
  defaultModel: 'Gemini 3.8 Flash (Low)',
  defaultBudgetCentsUsd: 1500,
  models: [
    {
      id: 'flash',
      label: 'Gemini 3.8 Flash',
      driver: 'agy',
      efforts: ['Low', 'Medium', 'High'].map((e) => ({ label: e, model: `Gemini 3.8 Flash (${e})` })),
    },
    {
      id: 'pro',
      label: 'Gemini 3.1 Pro',
      driver: 'agy',
      efforts: ['Low', 'High'].map((e) => ({ label: e, model: `Gemini 3.1 Pro (${e})` })),
    },
  ],
};

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
}));

jest.mock('@divergedev/remote-plugin-converge/api/queries', () => {
  const actual = jest.requireActual('@divergedev/remote-plugin-converge/api/queries') as typeof import('@divergedev/remote-plugin-converge/api/queries');
  return {
    generateWorkOrderRunId: actual.generateWorkOrderRunId,
    useCallerIdentity: () => ({
      data: {
        id: 'user-1',
        capabilities: {
          canSubmitTask: true,
          maxBudgetCentsUsd: 1500,
          elevationHints: {},
        },
      },
    }),
    useCatalogRepos: (query: string) => ({
      data: query ? [{ repoPath: 'org/service', team: 'platform', tenantId: '', dataRegion: 'us' }] : [],
    }),
    useWorkOrderOptions: () => ({ data: mockOptions.current, isError: !mockOptions.current }),
    useSubmitWorkOrder: () => ({ mutateAsync: mockSubmitMutateAsync, isPending: false }),
  };
});

describe('NewTaskScreen runId idempotency and rotation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockOptions.current = flashAndPro;
  });

  it('retains runId on identical retry after failure and rotates on edit or success', async () => {
    mockSubmitMutateAsync
      .mockRejectedValueOnce(new Error('network timeout'))
      .mockRejectedValueOnce(new Error('still failing'))
      .mockRejectedValueOnce(new Error('edited payload failed'))
      .mockResolvedValueOnce({ workflowId: 'wf-42' })
      .mockResolvedValueOnce({ workflowId: 'wf-43' });

    const { getByLabelText, getByRole, getByText } = await render(<NewTaskScreen />);
    await fireEvent.changeText(getByLabelText('Repository'), 'org/service');
    await fireEvent.changeText(getByLabelText('Team'), 'platform');
    await fireEvent.changeText(getByLabelText('Task instructions'), 'Fix flaky retry test');

    const submitBtn = getByRole('button', { name: 'Start task' });

    // Attempt 1 fails -> shows inline error alert without unhandled rejection.
    await fireEvent.press(submitBtn);
    await waitFor(() => {
      expect(getByText('network timeout')).toBeTruthy();
    });
    const firstRunId = (mockSubmitMutateAsync.mock.calls[0]?.[0] as { runId: string }).runId;
    expect(firstRunId).toMatch(/^run-/);

    // Attempt 2 retries identical payload -> must preserve exact runId.
    await fireEvent.press(submitBtn);
    await waitFor(() => {
      expect(getByText('still failing')).toBeTruthy();
    });
    const retryRunId = (mockSubmitMutateAsync.mock.calls[1]?.[0] as { runId: string }).runId;
    expect(retryRunId).toBe(firstRunId);

    // Editing payload rotates runId.
    await fireEvent.changeText(getByLabelText('Task instructions'), 'Fix flaky retry test v2');
    await fireEvent.press(submitBtn);
    await waitFor(() => {
      expect(getByText('edited payload failed')).toBeTruthy();
    });
    const editedRunId = (mockSubmitMutateAsync.mock.calls[2]?.[0] as { runId: string }).runId;
    expect(editedRunId).toMatch(/^run-/);
    expect(editedRunId).not.toBe(firstRunId);

    // Success displays dispatched workflow, clears error, and rotates runId for the next order.
    await fireEvent.press(submitBtn);
    await waitFor(() => {
      expect(getByText('Task started. Open wf-42 →')).toBeTruthy();
    });
    const succeededRunId = (mockSubmitMutateAsync.mock.calls[3]?.[0] as { runId: string }).runId;
    expect(succeededRunId).toBe(editedRunId);

    await fireEvent.press(submitBtn);
    await waitFor(() => {
      expect(getByText('Task started. Open wf-43 →')).toBeTruthy();
    });
    const nextOrderRunId = (mockSubmitMutateAsync.mock.calls[4]?.[0] as { runId: string }).runId;
    expect(nextOrderRunId).toMatch(/^run-/);
    expect(nextOrderRunId).not.toBe(succeededRunId);
  });
});

describe('NewTaskScreen model and budget', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockOptions.current = flashAndPro;
    mockSubmitMutateAsync.mockResolvedValue({ workflowId: 'wf-1' });
  });

  const renderFilled = async () => {
    const screen = await render(<NewTaskScreen />);
    await fireEvent.changeText(screen.getByLabelText('Repository'), 'org/ser');
    await fireEvent.press(screen.getByRole('button', { name: 'Use repository org/service' }));
    await fireEvent.changeText(screen.getByLabelText('Task instructions'), 'Add tests');
    return screen;
  };
  const submitted = () => mockSubmitMutateAsync.mock.calls[0]?.[0] as Record<string, unknown>;

  it('sends the defaults, and the repository fills in the team and region', async () => {
    const screen = await renderFilled();
    await fireEvent.press(screen.getByRole('button', { name: 'Start task' }));
    expect(submitted()).toMatchObject({
      repoPath: 'org/service',
      team: 'platform',
      dataRegion: 'us',
      driver: 'agy',
      model: 'Gemini 3.8 Flash (Low)',
      budgetCentsUsd: 1500,
    });
  });

  it('keeps the effort when the model changes, or falls back to the first one', async () => {
    const screen = await renderFilled();
    await fireEvent.press(screen.getByRole('radio', { name: 'High' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Gemini 3.1 Pro' }));
    expect(screen.getByRole('radio', { name: 'High' }).props.accessibilityState.checked).toBe(true);
    expect(screen.queryByRole('radio', { name: 'Medium' })).toBeNull();
    await fireEvent.changeText(screen.getByLabelText('Budget limit in US dollars'), '7.50');
    await fireEvent.press(screen.getByRole('button', { name: 'Start task' }));
    expect(submitted()).toMatchObject({ model: 'Gemini 3.1 Pro (High)', budgetCentsUsd: 750 });
  });

  it.each([
    ['20', 'Your role allows up to $15 per task.'],
    ['abc', 'Enter an amount in US dollars, for example 15 or 7.50.'],
    ['0', 'Enter an amount in US dollars, for example 15 or 7.50.'],
  ])('refuses a budget of %s', async (budget, message) => {
    const screen = await renderFilled();
    await fireEvent.changeText(screen.getByLabelText('Budget limit in US dollars'), budget);
    expect(screen.getAllByText(message).length).toBeGreaterThan(0);
    await fireEvent.press(screen.getByRole('button', { name: 'Start task' }));
    expect(mockSubmitMutateAsync).not.toHaveBeenCalled();
  });

  it('sends no model or budget for a codemod', async () => {
    const screen = await renderFilled();
    await fireEvent.press(screen.getByRole('button', { name: 'Advanced options' }));
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Run the command only, without an agent' }));
    expect(screen.queryByRole('radio', { name: 'Gemini 3.8 Flash' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Start task' }));
    expect(submitted()).toMatchObject({ codemodOnly: true, driver: '', model: '', budgetCentsUsd: 0 });
  });

  it('says so when the model list cannot be loaded', async () => {
    mockOptions.current = null;
    const screen = await renderFilled();
    expect(screen.getByText('The model list could not be loaded, so an agent cannot be selected.')).toBeTruthy();
  });
});
