import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import {
  createPluginRegistry,
  isGuidedWorkspace,
  resolveGuidedMode,
  useSessionStore,
  useUIStore,
  type CellConfig,
  type WorkspaceCapabilities,
} from '@divergedev/remote-core';
import { candelaPlugin } from '@divergedev/remote-plugin-candela';
import { convergePlugin, ConvergeSessionBanner } from '@divergedev/remote-plugin-converge';
import { divergePlugin } from '@divergedev/remote-plugin-diverge';
import { corePlugin } from '@divergedev/remote-shell';

const mockPush = jest.fn();
const mockReplace = jest.fn();
jest.mock('expo-router', () => ({
  router: {
    push: (...args: unknown[]) => mockPush(...args),
    replace: (...args: unknown[]) => mockReplace(...args),
  },
  useRouter: () => ({
    push: (...args: unknown[]) => mockPush(...args),
    replace: (...args: unknown[]) => mockReplace(...args),
    back: jest.fn(),
  }),
}));

const mockCallerIdentity = jest.fn();
const mockControlFlags = jest.fn();
const mockFactorySummary = jest.fn();

jest.mock('@divergedev/remote-plugin-converge/api/queries', () => ({
  useCallerIdentity: () => mockCallerIdentity(),
  useControlFlags: () => mockControlFlags(),
  useFactorySummary: () => mockFactorySummary(),
}));

const GUIDED_CAPS: WorkspaceCapabilities = {
  canCreateMission: true,
  canChat: true,
  canSubmitTask: false,
  canSteerTask: false,
  canApprovePlan: false,
  canMergeChange: false,
  canFleetRollout: false,
  canWriteFlags: false,
  canResetCanary: false,
  canVerifyAudit: false,
  canProposeRule: false,
};

const ENGINEER_CAPS: WorkspaceCapabilities = {
  ...GUIDED_CAPS,
  canSubmitTask: true,
  canSteerTask: true,
  canMergeChange: true,
};

describe('Guided Mode (capability-driven workspace)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useUIStore.getState().resetTransientState();
  });

  it('classifies workspace mode accurately from capabilities', () => {
    expect(isGuidedWorkspace(undefined)).toBe(false);
    expect(isGuidedWorkspace(null)).toBe(false);
    expect(isGuidedWorkspace(GUIDED_CAPS)).toBe(true);
    expect(isGuidedWorkspace(ENGINEER_CAPS)).toBe(false);
    expect(isGuidedWorkspace({ canWriteFlags: true })).toBe(false);
    expect(isGuidedWorkspace({ canProposeRule: true })).toBe(false);
    expect(isGuidedWorkspace({ canVerifyAudit: true })).toBe(false);
    expect(isGuidedWorkspace({ canFleetRollout: true })).toBe(false);
    expect(isGuidedWorkspace({ canResetCanary: true })).toBe(false);
  });

  it('unmounts operator, diverge, and candela tabs in Guided Mode while preserving them for engineers', () => {
    const registry = createPluginRegistry([convergePlugin, divergePlugin, candelaPlugin]);
    const makeCell = (plane: 'converge' | 'diverge' | 'candela'): CellConfig => ({
      id: `${plane}-us`,
      apiBaseUrl: `https://${plane}.example`,
      webBaseUrl: `https://${plane}.example`,
      universalLinkHost: `${plane}.example`,
      issuer: 'https://id.example',
      mobileClientId: 'remote-test',
      scopes: ['openid', 'profile'],
      redirectUri: 'remote://callback',
      displayName: plane,
      cellRegion: 'us',
      plane,
    });
    const pairedCells: CellConfig[] = [
      makeCell('converge'),
      makeCell('diverge'),
      makeCell('candela'),
    ];

    const guidedTabs = registry
      .getTabs({
        activeCell: pairedCells[0],
        pairedCells,
        isWeb: true,
        capabilities: GUIDED_CAPS,
        isGuidedMode: true,
      })
      .map((t) => t.id);
    expect(guidedTabs).toEqual(['inbox', 'missions']);

    const engineerTabs = registry
      .getTabs({
        activeCell: pairedCells[0],
        pairedCells,
        isWeb: true,
        capabilities: ENGINEER_CAPS,
        isGuidedMode: false,
      })
      .map((t) => t.id);
    expect(engineerTabs).toEqual(['inbox', 'missions', 'floor', 'catalog', 'ops', 'diverge', 'candela-spend']);

    const defaultTabs = registry
      .getTabs({
        activeCell: pairedCells[0],
        pairedCells,
        isWeb: true,
      })
      .map((t) => t.id);
    expect(defaultTabs).toEqual(['inbox', 'missions', 'floor', 'catalog', 'ops', 'diverge', 'candela-spend']);
  });

  it('hides Ops shortcut in ConvergeSessionBanner when paused in Guided Mode', async () => {
    mockCallerIdentity.mockReturnValue({
      data: { capabilities: GUIDED_CAPS, sessionRefreshUrl: '', cellRegion: 'us' },
      refetch: jest.fn(),
    });
    mockControlFlags.mockReturnValue({ data: { paused: true } });
    mockFactorySummary.mockReturnValue({ data: { controlFlags: { paused: true }, canaryCircuitOpen: false } });

    const { getByText, queryByText } = await render(<ConvergeSessionBanner />);
    expect(getByText('Workspace runs are currently paused by an administrator')).toBeTruthy();
    expect(queryByText('Ops')).toBeNull();
    expect(getByText('Refresh')).toBeTruthy();
  });

  it('keeps Ops shortcut in ConvergeSessionBanner for engineers when paused', async () => {
    mockCallerIdentity.mockReturnValue({
      data: { capabilities: ENGINEER_CAPS, sessionRefreshUrl: '', cellRegion: 'us' },
      refetch: jest.fn(),
    });
    mockControlFlags.mockReturnValue({ data: { paused: true } });
    mockFactorySummary.mockReturnValue({ data: { controlFlags: { paused: true }, canaryCircuitOpen: false } });

    const { getByText } = await render(<ConvergeSessionBanner />);
    expect(getByText(/Factory PAUSED/)).toBeTruthy();
    expect(getByText('Ops')).toBeTruthy();
  });

  it('resolves operator preview toggle safely without letting guided callers exit', () => {
    expect(resolveGuidedMode(GUIDED_CAPS, false)).toBe(true);
    expect(resolveGuidedMode(GUIDED_CAPS, true)).toBe(true);
    expect(resolveGuidedMode(ENGINEER_CAPS, false)).toBe(false);
    expect(resolveGuidedMode(ENGINEER_CAPS, true)).toBe(true);
    expect(resolveGuidedMode(null, false)).toBe(false);
    expect(resolveGuidedMode(null, true)).toBe(true);
  });

  it('manages guidedPreview strictly in-memory inside useUIStore', () => {
    expect(useUIStore.getState().guidedPreview).toBe(false);
    useUIStore.getState().toggleGuidedPreview();
    expect(useUIStore.getState().guidedPreview).toBe(true);
    useUIStore.getState().setGuidedPreview(false);
    expect(useUIStore.getState().guidedPreview).toBe(false);
    useUIStore.getState().setGuidedPreview(true);
    useUIStore.getState().resetTransientState();
    expect(useUIStore.getState().guidedPreview).toBe(false);
  });

  it('hides Ops shortcut in ConvergeSessionBanner when engineer enables Guided View preview', async () => {
    useUIStore.getState().setGuidedPreview(true);
    mockCallerIdentity.mockReturnValue({
      data: { capabilities: ENGINEER_CAPS, sessionRefreshUrl: '', cellRegion: 'us' },
      refetch: jest.fn(),
    });
    mockControlFlags.mockReturnValue({ data: { paused: true } });
    mockFactorySummary.mockReturnValue({ data: { controlFlags: { paused: true }, canaryCircuitOpen: false } });

    const { getByText, queryByText } = await render(<ConvergeSessionBanner />);
    expect(getByText('Workspace runs are currently paused by an administrator')).toBeTruthy();
    expect(queryByText('Ops')).toBeNull();
    expect(getByText('Refresh')).toBeTruthy();
  });

  it('shows Guided View toggle card in MoreHubScreen for eligible engineers and navigates to /missions', async () => {
    const MoreHubScreen = corePlugin.routes![0].component;
    useSessionStore.setState({ demoMode: false });
    mockCallerIdentity.mockReturnValue({
      data: { capabilities: ENGINEER_CAPS, sessionRefreshUrl: '', cellRegion: 'us' },
      refetch: jest.fn(),
    });
    mockControlFlags.mockReturnValue({ data: { paused: false } });
    mockFactorySummary.mockReturnValue({ data: { controlFlags: { paused: false }, canaryCircuitOpen: false } });

    const { getByText } = await render(<MoreHubScreen pluginId="core" path="more" params={{}} />);
    const toggleCard = getByText('Guided View');
    expect(toggleCard).toBeTruthy();
    fireEvent.press(toggleCard);
    expect(useUIStore.getState().guidedPreview).toBe(true);
    expect(mockReplace).toHaveBeenCalledWith('/missions');
  });

  it('hides Guided View toggle card in MoreHubScreen for capability-guided callers', async () => {
    const MoreHubScreen = corePlugin.routes![0].component;
    useSessionStore.setState({ demoMode: false });
    mockCallerIdentity.mockReturnValue({
      data: { capabilities: GUIDED_CAPS, sessionRefreshUrl: '', cellRegion: 'us' },
      refetch: jest.fn(),
    });
    mockControlFlags.mockReturnValue({ data: { paused: false } });
    mockFactorySummary.mockReturnValue({ data: { controlFlags: { paused: false }, canaryCircuitOpen: false } });

    const { queryByText } = await render(<MoreHubScreen pluginId="core" path="more" params={{}} />);
    expect(queryByText('Guided View')).toBeNull();
    expect(queryByText('Exit Guided Preview')).toBeNull();
  });
});
