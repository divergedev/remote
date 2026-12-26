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

  it('uses two-step armed confirmation on web with cancel and 5s auto-reset', async () => {
    jest.useFakeTimers();
    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
    const onConfirm = jest.fn();
    const { getByLabelText, queryByLabelText } = await render(
      <SlideToConfirm
        label="Pause Factory"
        confirmLabel="Pause"
        onConfirm={onConfirm}
      />,
    );

    // 1st click arms; does NOT confirm.
    await fireEvent.press(getByLabelText('Pause: Pause Factory'));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(getByLabelText('Click again to confirm: Pause Factory')).toBeTruthy();

    // Cancel disarms.
    await fireEvent.press(getByLabelText('Cancel: Pause Factory'));
    expect(queryByLabelText('Click again to confirm: Pause Factory')).toBeNull();
    expect(getByLabelText('Pause: Pause Factory')).toBeTruthy();

    // Auto-reset after 5s.
    await fireEvent.press(getByLabelText('Pause: Pause Factory'));
    expect(getByLabelText('Click again to confirm: Pause Factory')).toBeTruthy();
    await act(async () => {
      jest.advanceTimersByTime(5_000);
    });
    expect(queryByLabelText('Click again to confirm: Pause Factory')).toBeNull();

    // Two clicks within 5s fires onConfirm once and resets.
    await fireEvent.press(getByLabelText('Pause: Pause Factory'));
    await fireEvent.press(getByLabelText('Click again to confirm: Pause Factory'));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith('');
    expect(queryByLabelText('Click again to confirm: Pause Factory')).toBeNull();
  });
});
