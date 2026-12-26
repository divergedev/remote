import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { ExplainAutoMergeCard } from '@divergedev/remote-plugin-converge/components/ExplainAutoMergeCard';
import { ReadinessBadge } from '@divergedev/remote-plugin-converge/components/ReadinessBadge';
import { AutonomyAction } from '@divergedev/remote-plugin-converge/gen/converge/v1/studio_pb';

describe('ReadinessBadge', () => {
  it('renders promote badge and fires onApplyAction via SlideToConfirm', async () => {
    const onApplyAction = jest.fn().mockResolvedValue(undefined);
    await render(
      <ReadinessBadge
        item={{
          repoPath: 'org/payments',
          currentStage: 'shadow',
          recommendedStage: 'tier0a',
          action: 'promote',
          score: 94,
          promotionEnabled: true,
        }}
        onApplyAction={onApplyAction}
      />,
    );

    expect(screen.getByText('Score 94/100')).toBeTruthy();
    expect(screen.getByText('shadow → tier0a')).toBeTruthy();
    expect(screen.getByText('PROMOTE')).toBeTruthy();

    await fireEvent.press(
      screen.getByLabelText('Promote: Promote org/payments to tier0a'),
    );
    await waitFor(() => {
      expect(onApplyAction).toHaveBeenCalledWith(
        AutonomyAction.PROMOTE,
        'tier0a',
        'Promoted via Trust Ladder cockpit',
      );
    });
  });

  it('renders demotion active badge and requalify action', async () => {
    const onApplyAction = jest.fn().mockResolvedValue(undefined);
    await render(
      <ReadinessBadge
        item={{
          repoPath: 'org/billing',
          currentStage: 'tier0a',
          recommendedStage: 'shadow',
          action: 'demote',
          score: 40,
          demotionActive: true,
          failingGates: ['flake_rate'],
        }}
        onApplyAction={onApplyAction}
      />,
    );

    expect(screen.getByText('DEMOTION ACTIVE')).toBeTruthy();
    expect(screen.getByText('Failing gates: flake_rate')).toBeTruthy();

    await fireEvent.changeText(
      screen.getByLabelText('Root cause and verification note'),
      'fixed flaky test',
    );
    await fireEvent.press(screen.getByLabelText('Requalify: Requalify org/billing'));
    await waitFor(() => {
      expect(onApplyAction).toHaveBeenCalledWith(
        AutonomyAction.REQUALIFY,
        'tier0a',
        'fixed flaky test',
      );
    });
  });

  it('renders hold state without mutation sliders', async () => {
    await render(
      <ReadinessBadge
        item={{
          repoPath: 'org/core',
          currentStage: 'tier0a',
          recommendedStage: 'tier0a',
          action: 'hold',
          score: 78,
          failingGates: ['consecutive_days'],
        }}
      />,
    );

    expect(screen.getByText('HOLD')).toBeTruthy();
    expect(screen.getByText('Failing gates: consecutive_days')).toBeTruthy();
    expect(screen.queryByLabelText(/Promote:/)).toBeNull();
  });
});

describe('ExplainAutoMergeCard serverExplanation', () => {
  it('renders Auto-Merge Eligible when server allows auto-merge', async () => {
    await render(
      <ExplainAutoMergeCard
        gates={[]}
        serverExplanation={{ allowed: true, primaryReason: 'All server policy checks passed.' }}
      />,
    );

    expect(screen.getByText('Auto-Merge Eligible')).toBeTruthy();
    expect(screen.getByText('All server policy checks passed.')).toBeTruthy();
  });

  it('renders blocking checks with reason codes and remediation guidance', async () => {
    await render(
      <ExplainAutoMergeCard
        gates={[]}
        serverExplanation={{
          allowed: false,
          primaryReason: 'Blocked by missing approval.',
          checks: [
            {
              name: 'codeowners',
              passed: false,
              reasonCode: 'MISSING_APPROVAL',
              detail: 'Needs 1 CODEOWNERS sign-off',
              remediation: 'Request review from service owner',
            },
            { name: 'ci_green', passed: true },
          ],
        }}
      />,
    );

    expect(screen.getByText('Why Not Auto-Merged?')).toBeTruthy();
    expect(screen.getByText('Blocked by missing approval.')).toBeTruthy();
    expect(
      screen.getByText(/codeowners \(MISSING_APPROVAL\): Needs 1 CODEOWNERS sign-off — Fix: Request review from service owner/),
    ).toBeTruthy();
  });

  it('falls back to fenceRows when serverExplanation is absent', async () => {
    await render(
      <ExplainAutoMergeCard
        gates={[{ name: 'ci_green', passed: false, status: 'pending', required: true }]}
      />,
    );

    expect(screen.getByText('Why Not Auto-Merged?')).toBeTruthy();
    expect(screen.getByText(/ci_green \(pending\)/)).toBeTruthy();
  });
});
