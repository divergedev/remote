import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { ExplainAutoMergeCard } from '@divergedev/remote-plugin-converge/components/ExplainAutoMergeCard';
import {
  QUICK_STEER_PRESETS,
  QuickSteerChips,
} from '@divergedev/remote-plugin-converge/components/QuickSteerChips';

describe('ExplainAutoMergeCard', () => {
  it('returns null when there are no gates', async () => {
    const { toJSON } = await render(<ExplainAutoMergeCard gates={[]} />);
    expect(toJSON()).toBeNull();
  });

  it('lists blocking required gates and advisory pending count', async () => {
    await render(
      <ExplainAutoMergeCard
        runState="VERIFYING"
        gates={[
          { name: 'ci_green', passed: true, status: 'passed', required: true },
          { name: 'codeowners', passed: false, status: 'pending', detail: 'Needs 1 approval', required: true },
          { name: 'policy_digest', passed: false, status: 'failed', required: true },
          { name: 'critic_hint', passed: false, status: 'pending', required: false },
        ]}
      />,
    );

    expect(screen.getByText('Why Not Auto-Merged?')).toBeTruthy();
    expect(screen.getByText(/2 required gate\(s\) blocking auto-merge \(state: VERIFYING\)/)).toBeTruthy();
    expect(screen.getByText(/codeowners \(pending\): Needs 1 approval/)).toBeTruthy();
    expect(screen.getByText(/policy_digest \(failed\): Awaiting verification/)).toBeTruthy();
    expect(screen.getByText(/Plus 1 advisory gate\(s\) not passed\./)).toBeTruthy();
  });

  it('shows clear state when all required gates pass even if advisory gates have not passed', async () => {
    await render(
      <ExplainAutoMergeCard
        runState="PUBLISHED"
        gates={[
          { name: 'ci_green', passed: true, status: 'passed', required: true },
          { name: 'advisory_check', passed: false, status: 'failed', required: false },
        ]}
      />,
    );

    expect(screen.getByText('Auto-Merge Gates Clear')).toBeTruthy();
    expect(screen.getByText(/1 advisory gate\(s\) not passed\./)).toBeTruthy();
  });

  it('warns when server merge-gate evidence is missing even if local gates pass', async () => {
    await render(
      <ExplainAutoMergeCard
        runState="VERIFYING"
        hasServerGates={false}
        gates={[{ name: 'residency_pinned', passed: true, status: 'passed', required: true }]}
      />,
    );

    expect(screen.getByText('Gate Evidence Incomplete')).toBeTruthy();
    expect(screen.getByText(/No server merge-gate rows were returned/)).toBeTruthy();
  });
});

describe('QuickSteerChips', () => {
  it('invokes onSteer with preset instructions and displays queued feedback', async () => {
    const onSteer = jest.fn().mockResolvedValue(undefined);
    await render(<QuickSteerChips canSteer onSteer={onSteer} />);

    const preset = QUICK_STEER_PRESETS[0];
    await fireEvent.press(screen.getByLabelText(`Quick steer: ${preset.label}`));

    await waitFor(() => {
      expect(onSteer).toHaveBeenCalledWith(preset.instructions, preset.label);
      const msg = screen.getByText(`Steer queued: ${preset.label}`);
      expect(msg.props.accessibilityLiveRegion).toBe('polite');
      expect(msg.props.accessibilityRole).toBeUndefined();
    });
  });

  it('displays an error message when onSteer rejects', async () => {
    const onSteer = jest.fn().mockRejectedValue(new Error('head SHA stale'));
    await render(<QuickSteerChips canSteer onSteer={onSteer} />);

    const preset = QUICK_STEER_PRESETS[1];
    await fireEvent.press(screen.getByLabelText(`Quick steer: ${preset.label}`));

    await waitFor(() => {
      const msg = screen.getByText('head SHA stale');
      expect(msg.props.accessibilityRole).toBe('alert');
      expect(msg.props.accessibilityLiveRegion).toBe('assertive');
    });
  });

  it('disables chips and shows hint when canSteer is false or busy is true', async () => {
    const onSteer = jest.fn();
    await render(
      <QuickSteerChips canSteer={false} disabledHint="Requires engineer role" onSteer={onSteer} />,
    );

    expect(screen.getByText('Requires engineer role')).toBeTruthy();
    const chip = screen.getByLabelText(`Quick steer: ${QUICK_STEER_PRESETS[0].label}`);
    expect(chip.props.accessibilityState).toEqual({ disabled: true });
    await fireEvent.press(chip);
    expect(onSteer).not.toHaveBeenCalled();

    const busyResult = await render(<QuickSteerChips canSteer busy onSteer={onSteer} />);
    const busyChip = busyResult.getByLabelText(`Quick steer: ${QUICK_STEER_PRESETS[0].label}`);
    expect(busyChip.props.accessibilityState).toEqual({ disabled: true });
  });
});
