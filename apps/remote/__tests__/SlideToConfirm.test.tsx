import { act, fireEvent, render } from '@testing-library/react-native';
import React from 'react';
import { Platform } from 'react-native';
import { SlideToConfirm } from '@divergedev/remote-core/components/SlideToConfirm';

describe('SlideToConfirm', () => {
  const originalOS = Platform.OS;

  afterEach(() => {
    jest.useRealTimers();
    Object.defineProperty(Platform, 'OS', { value: originalOS, configurable: true });
  });

  it('uses native accessibilityAction activate instead of single press and enforces ZERO_PHI_TEXT_INPUT_PROPS', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
    const onConfirm = jest.fn();
    const { getByLabelText } = await render(
      <SlideToConfirm
        label="Pause Factory"
        confirmLabel="Confirm"
        requireReason
        reasonPlaceholder="Audit reason"
        onConfirm={onConfirm}
      />,
    );

    const input = getByLabelText('Audit reason');
    expect(input.props.autoCorrect).toBe(false);
    expect(input.props.spellCheck).toBe(false);
    expect(input.props.autoComplete).toBe('off');
    expect(input.props.importantForAutofill).toBe('no');
    expect(input.props.textContentType).toBe('none');

    const track = getByLabelText('Confirm: Pause Factory');
    expect(track.props.accessibilityRole).toBe('adjustable');
    expect(track.props.accessibilityActions).toEqual([{ name: 'activate', label: 'Confirm' }]);

    // Blocked when required reason is blank.
    await fireEvent(track, 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
    expect(onConfirm).not.toHaveBeenCalled();

    // Plain tap does not trigger confirmation.
    await fireEvent.changeText(input, 'incident response');
    await fireEvent.press(track);
    expect(onConfirm).not.toHaveBeenCalled();

    // Explicit accessibility activate action triggers confirmation.
    await fireEvent(track, 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith('incident response');
  });

  it('uses two-step armed confirmation on web with cooldown, Escape/cancel, prop-change reset, and 8s auto-reset', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
    const onConfirm = jest.fn();
    const view = await render(
      <SlideToConfirm
        label="Pause Factory"
        confirmLabel="Pause"
        onConfirm={onConfirm}
      />,
    );

    // 1st click arms; does NOT confirm.
    await fireEvent.press(view.getByLabelText('Pause: Pause Factory'));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(view.getByLabelText('Press again to confirm: Pause Factory')).toBeTruthy();

    // Immediate double-click within 350ms cooldown is ignored.
    await fireEvent.press(view.getByLabelText('Press again to confirm: Pause Factory'));
    expect(onConfirm).not.toHaveBeenCalled();

    // Cancel disarms.
    await fireEvent.press(view.getByLabelText('Cancel: Pause Factory'));
    expect(view.queryByLabelText('Press again to confirm: Pause Factory')).toBeNull();
    expect(view.getByLabelText('Pause: Pause Factory')).toBeTruthy();

    // Prop change disarms.
    await fireEvent.press(view.getByLabelText('Pause: Pause Factory'));
    expect(view.getByLabelText('Press again to confirm: Pause Factory')).toBeTruthy();
    await view.rerender(
      <SlideToConfirm
        label="Pause Auto-Merge"
        confirmLabel="Pause"
        onConfirm={onConfirm}
      />,
    );
    expect(view.queryByLabelText('Press again to confirm: Pause Auto-Merge')).toBeNull();
    await view.rerender(
      <SlideToConfirm
        label="Pause Factory"
        confirmLabel="Pause"
        onConfirm={onConfirm}
      />,
    );

    // Auto-reset after 8s.
    await fireEvent.press(view.getByLabelText('Pause: Pause Factory'));
    expect(view.getByLabelText('Press again to confirm: Pause Factory')).toBeTruthy();
    await act(async () => {
      jest.advanceTimersByTime(8_000);
    });
    expect(view.queryByLabelText('Press again to confirm: Pause Factory')).toBeNull();

    // Two presses spaced past 350ms cooldown inside 8s fire onConfirm once and reset.
    await fireEvent.press(view.getByLabelText('Pause: Pause Factory'));
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    await fireEvent.press(view.getByLabelText('Press again to confirm: Pause Factory'));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith('');
    expect(view.queryByLabelText('Press again to confirm: Pause Factory')).toBeNull();
  });

  it('stays armed when parent re-renders with a new inline onConfirm identity and recovers from synchronous throw', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
    const calls: string[] = [];
    const view = await render(
      <SlideToConfirm
        label="Pause Factory"
        confirmLabel="Pause"
        onConfirm={() => {
          calls.push('first');
          throw new Error('sync boom');
        }}
      />,
    );

    await fireEvent.press(view.getByLabelText('Pause: Pause Factory'));
    expect(view.getByLabelText('Press again to confirm: Pause Factory')).toBeTruthy();

    // Parent re-renders with a brand-new inline callback reference -> must STAY armed.
    await view.rerender(
      <SlideToConfirm
        label="Pause Factory"
        confirmLabel="Pause"
        onConfirm={() => {
          calls.push('re-rendered-throw');
          throw new Error('sync boom');
        }}
      />,
    );
    expect(view.getByLabelText('Press again to confirm: Pause Factory')).toBeTruthy();

    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    await fireEvent.press(view.getByLabelText('Press again to confirm: Pause Factory'));
    expect(calls).toEqual(['re-rendered-throw']);

    // Re-arm and confirm again to prove confirmInFlightRef was cleared after sync throw.
    await view.rerender(
      <SlideToConfirm
        label="Pause Factory"
        confirmLabel="Pause"
        onConfirm={() => {
          calls.push('recovered');
        }}
      />,
    );
    await fireEvent.press(view.getByLabelText('Pause: Pause Factory'));
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    await fireEvent.press(view.getByLabelText('Press again to confirm: Pause Factory'));
    expect(calls).toEqual(['re-rendered-throw', 'recovered']);
  });
});
