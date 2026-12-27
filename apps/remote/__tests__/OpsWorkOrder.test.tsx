import { fireEvent, render, waitFor } from '@testing-library/react-native';
import React from 'react';
import OpsScreen from '@divergedev/remote-plugin-converge/screens/OpsScreen';
import { formatUsd, parseUsdToCents } from '@divergedev/remote-plugin-converge/components/WorkOrderForm';

const mockSubmitMutateAsync = jest.fn();
const mockOptions: { current: unknown; isLoading?: boolean; isError?: boolean } = { current: null };
const mockCapabilities: { maxBudgetCentsUsd: number } = { maxBudgetCentsUsd: 1500 };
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
const noopMutation = () => ({ mutateAsync: jest.fn(async () => ({})), isPending: false });

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
}));

jest.mock('@divergedev/remote-plugin-converge/api/queries', () => {
  const actual = jest.requireActual('@divergedev/remote-plugin-converge/api/queries') as typeof import('@divergedev/remote-plugin-converge/api/queries');
  return {
    formatTimestamp: () => '2026-12-20T00:00:00Z',
    generateWorkOrderRunId: actual.generateWorkOrderRunId,
    useCallerIdentity: () => ({
      data: {
        id: 'user-1',
        capabilities: {
          canWriteFlags: true,
          canResetCanary: true,
          canVerifyAudit: true,
          canSubmitTask: true,
          maxBudgetCentsUsd: mockCapabilities.maxBudgetCentsUsd,
          interactiveWebSession: true,
          elevationHints: {},
        },
      },
    }),
    useCatalogRepos: (_query: string, opts?: { enabled?: boolean }) => ({
      data:
        opts?.enabled === false
          ? []
          : [{ repoPath: 'org/service', team: 'platform', tenantId: 'hosp-a', dataRegion: 'us' }],
    }),
    useWorkOrderOptions: () => ({
      data: mockOptions.current,
      isLoading: Boolean(mockOptions.isLoading),
      isError: mockOptions.isError ?? !mockOptions.current,
    }),
    useConnectedOAuth: () => ({ data: { accounts: [], availableConnectors: [], dataRegion: 'us' }, refetch: jest.fn() }),
    useControlFlags: () => ({ data: { paused: false, autoMergePaused: false } }),
    useCompliancePosture: () => ({ data: undefined, isLoading: false, isError: false, error: null, refetch: jest.fn() }),
    useExportComplianceProof: noopMutation,
    useFailureMemories: () => ({ data: { memories: [], dataRegion: 'us', totalPreventedRetries: 0, graduationCandidateCount: 0 }, isLoading: false, isError: false, refetch: jest.fn() }),
    useExplainAuthz: noopMutation,
    useFactorySummary: () => ({ data: null }),
    useResetCanaryCircuit: noopMutation,
    useRevokeConnectedOAuth: noopMutation,
    useSetControlFlags: noopMutation,
    useStartOAuthConnect: noopMutation,
    useSubmitWorkOrder: () => ({ mutateAsync: mockSubmitMutateAsync, isPending: false }),
    useVerifyAuditChain: noopMutation,
  };
});

describe('OpsScreen work-order runId idempotency and rotation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockOptions.current = flashAndPro;
    mockOptions.isLoading = false;
    mockOptions.isError = undefined;
    mockCapabilities.maxBudgetCentsUsd = 1500;
  });

  it('retains runId on identical retry after failure, clears stale workflow banner, and rotates on edit or success', async () => {
    mockSubmitMutateAsync
      .mockRejectedValueOnce(new Error('network timeout'))
      .mockRejectedValueOnce(new Error('still failing'))
      .mockRejectedValueOnce(new Error('edited payload failed'))
      .mockResolvedValueOnce({ workflowId: 'wf-42' })
      .mockRejectedValueOnce(new Error('second order failed'));

    const { getByPlaceholderText, getByRole, getByText, queryByText } = await render(<OpsScreen />);
    await fireEvent.changeText(getByPlaceholderText('Repository path'), 'org/service');
    await fireEvent.changeText(getByPlaceholderText('Team'), 'platform');
    await fireEvent.changeText(getByPlaceholderText('Intent summary'), 'Fix flaky retry test');

    const submitBtn = getByRole('button', { name: 'Submit Work Order' });

    await fireEvent.press(submitBtn);
    await waitFor(() => {
      expect(getByText('network timeout')).toBeTruthy();
    });
    const firstRunId = (mockSubmitMutateAsync.mock.calls[0]?.[0] as { runId: string }).runId;
    expect(firstRunId).toMatch(/^run-/);

    await fireEvent.press(submitBtn);
    await waitFor(() => {
      expect(getByText('still failing')).toBeTruthy();
    });
    const retryRunId = (mockSubmitMutateAsync.mock.calls[1]?.[0] as { runId: string }).runId;
    expect(retryRunId).toBe(firstRunId);

    await fireEvent.changeText(getByPlaceholderText('Intent summary'), 'Fix flaky retry test v2');
    await fireEvent.press(submitBtn);
    await waitFor(() => {
      expect(getByText('edited payload failed')).toBeTruthy();
    });
    const editedRunId = (mockSubmitMutateAsync.mock.calls[2]?.[0] as { runId: string }).runId;
    expect(editedRunId).toMatch(/^run-/);
    expect(editedRunId).not.toBe(firstRunId);

    await fireEvent.press(submitBtn);
    await waitFor(() => {
      expect(getByText('Dispatched workflow: wf-42 →')).toBeTruthy();
    });
    const succeededRunId = (mockSubmitMutateAsync.mock.calls[3]?.[0] as { runId: string }).runId;
    expect(succeededRunId).toBe(editedRunId);

    await fireEvent.press(submitBtn);
    await waitFor(() => {
      expect(getByText('second order failed')).toBeTruthy();
    });
    expect(queryByText('Dispatched workflow: wf-42 →')).toBeNull();
    const nextOrderRunId = (mockSubmitMutateAsync.mock.calls[4]?.[0] as { runId: string }).runId;
    expect(nextOrderRunId).toMatch(/^run-/);
    expect(nextOrderRunId).not.toBe(succeededRunId);
  });
});

describe('OpsScreen work-order model and budget', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockOptions.current = flashAndPro;
    mockOptions.isLoading = false;
    mockOptions.isError = undefined;
    mockCapabilities.maxBudgetCentsUsd = 1500;
    mockSubmitMutateAsync.mockResolvedValue({ workflowId: 'wf-1' });
  });

  const renderFilled = async () => {
    const screen = await render(<OpsScreen />);
    await fireEvent.changeText(screen.getByPlaceholderText('Repository path'), 'org/ser');
    await fireEvent.press(screen.getByRole('button', { name: 'Use repository org/service' }));
    await fireEvent.changeText(screen.getByPlaceholderText('Intent summary'), 'Add tests');
    return screen;
  };
  const submitted = () => mockSubmitMutateAsync.mock.calls[0]?.[0] as Record<string, unknown>;

  it('sends the defaults, fills team/tenant/region from suggestion, and clears hidden metadata on manual repo edit', async () => {
    const screen = await renderFilled();
    await fireEvent.press(screen.getByRole('button', { name: 'Submit Work Order' }));
    expect(submitted()).toMatchObject({
      repoPath: 'org/service',
      team: 'platform',
      tenantId: 'hosp-a',
      dataRegion: 'us',
      driver: 'agy',
      model: 'Gemini 3.8 Flash (Low)',
      budgetCentsUsd: 1500,
    });

    await fireEvent.changeText(screen.getByPlaceholderText('Repository path'), 'org/manual-repo');
    await fireEvent.press(screen.getByRole('button', { name: 'Submit Work Order' }));
    expect(mockSubmitMutateAsync.mock.calls[1]?.[0]).toMatchObject({
      repoPath: 'org/manual-repo',
      tenantId: '',
      dataRegion: '',
    });
  });

  it('keeps matching effort across models and falls back to Low when unavailable', async () => {
    const screen = await renderFilled();
    await fireEvent.press(screen.getByRole('radio', { name: 'High' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Gemini 3.1 Pro' }));
    expect(screen.getByRole('radio', { name: 'High' }).props.accessibilityState.checked).toBe(true);
    expect(screen.queryByRole('radio', { name: 'Medium' })).toBeNull();

    await fireEvent.press(screen.getByRole('radio', { name: 'Gemini 3.8 Flash' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Medium' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Gemini 3.1 Pro' }));
    expect(screen.getByRole('radio', { name: 'Low' }).props.accessibilityState.checked).toBe(true);

    await fireEvent.changeText(screen.getByLabelText('Work order budget limit in US dollars'), '$7.50');
    await fireEvent.press(screen.getByRole('button', { name: 'Submit Work Order' }));
    expect(submitted()).toMatchObject({ model: 'Gemini 3.1 Pro (Low)', budgetCentsUsd: 750 });
  });

  it('clamps initial budget to role cap when cell default exceeds cap and rejects empty budget', async () => {
    mockCapabilities.maxBudgetCentsUsd = 500;
    const screen = await renderFilled();
    expect(screen.getByLabelText('Work order budget limit in US dollars').props.value).toBe('5');
    await fireEvent.changeText(screen.getByLabelText('Work order budget limit in US dollars'), '');
    expect(screen.getAllByText('Your role allows up to $5 per task.')).toHaveLength(1);
    await fireEvent.press(screen.getByRole('button', { name: 'Submit Work Order' }));
    expect(mockSubmitMutateAsync).not.toHaveBeenCalled();
  });

  it.each([
    ['20', 'Your role allows up to $15 per task.'],
    ['abc', 'Enter an amount in US dollars, for example 15 or 7.50.'],
    ['0', 'Enter an amount in US dollars, for example 15 or 7.50.'],
  ])('refuses a budget of %s', async (budget, message) => {
    const screen = await renderFilled();
    await fireEvent.changeText(screen.getByLabelText('Work order budget limit in US dollars'), budget);
    expect(screen.getAllByText(message)).toHaveLength(1);
    await fireEvent.press(screen.getByRole('button', { name: 'Submit Work Order' }));
    expect(mockSubmitMutateAsync).not.toHaveBeenCalled();
  });

  it('sends no model or budget for a codemod', async () => {
    const screen = await renderFilled();
    await fireEvent.press(screen.getByRole('button', { name: 'Advanced options' }));
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Codemod Only' }));
    expect(screen.queryByRole('radio', { name: 'Gemini 3.8 Flash' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Submit Work Order' }));
    expect(submitted()).toMatchObject({ codemodOnly: true, driver: '', model: '', budgetCentsUsd: 0 });
  });

  it('blocks submit when the model list fails or returns empty', async () => {
    mockOptions.current = null;
    const screen = await renderFilled();
    expect(screen.getByText('The model list could not be loaded, so an agent cannot be selected.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Submit Work Order' }));
    expect(mockSubmitMutateAsync).not.toHaveBeenCalled();
  });

  it('formats non-finite cents safely and parses optional leading $', () => {
    expect(formatUsd(NaN)).toBe('0');
    expect(parseUsdToCents('$12.50')).toBe(1250);
  });
});
