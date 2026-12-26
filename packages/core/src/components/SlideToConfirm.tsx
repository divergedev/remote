import React, { useEffect, useRef, useState } from 'react';
import {
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useTheme } from '../theme/tokens';
import { ZERO_PHI_TEXT_INPUT_PROPS } from '../utils/dlp-guard';

export interface SlideToConfirmProps {
  label: string;
  confirmLabel?: string;
  requireReason?: boolean;
  reasonPlaceholder?: string;
  disabled?: boolean;
  danger?: boolean;
  busy?: boolean;
  onConfirm: (reason: string) => void | Promise<void>;
}

const THUMB_SIZE = 44;
const WEB_ARM_TIMEOUT_MS = 8_000;
const WEB_ARM_COOLDOWN_MS = 350;

async function triggerHaptic(): Promise<void> {
  if (Platform.OS === 'web') {
    return;
  }
  try {
    const Haptics = await import('expo-haptics');
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
  } catch {
    // Ignore when haptics are unavailable (e.g., Simulator or Jest).
  }
}

export function SlideToConfirm({
  label,
  confirmLabel = 'Confirm',
  requireReason = false,
  reasonPlaceholder = 'Reason (required for audit log)',
  disabled = false,
  danger = true,
  busy = false,
  onConfirm,
}: SlideToConfirmProps) {
  const theme = useTheme();
  const [reason, setReason] = useState('');
  const [trackWidth, setTrackWidth] = useState(260);
  const [offsetX, setOffsetX] = useState(0);
  const [webArmed, setWebArmed] = useState(false);
  const armTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const armedAtRef = useRef<number>(0);
  const confirmInFlightRef = useRef(false);
  const onConfirmRef = useRef(onConfirm);
  onConfirmRef.current = onConfirm;
  const maxSlide = Math.max(trackWidth - THUMB_SIZE - 8, 1);

  const reasonMissing = requireReason && reason.trim().length === 0;
  const isBlocked = disabled || busy || reasonMissing;

  const clearArmTimer = () => {
    if (armTimerRef.current !== null) {
      clearTimeout(armTimerRef.current);
      armTimerRef.current = null;
    }
  };

  const resetWebArm = () => {
    clearArmTimer();
    armedAtRef.current = 0;
    setWebArmed(false);
  };

  useEffect(() => {
    if (isBlocked) {
      resetWebArm();
    }
    return () => {
      clearArmTimer();
    };
  }, [isBlocked]);

  useEffect(() => {
    resetWebArm();
  }, [label, confirmLabel]);

  useEffect(() => {
    if (
      Platform.OS !== 'web' ||
      !webArmed ||
      typeof window === 'undefined' ||
      typeof window.addEventListener !== 'function'
    ) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        resetWebArm();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener?.('keydown', onKeyDown);
    };
  }, [webArmed]);

  const fireConfirm = () => {
    if (isBlocked || confirmInFlightRef.current) {
      return;
    }
    confirmInFlightRef.current = true;
    resetWebArm();
    void triggerHaptic();
    const submitted = reason.trim();
    setOffsetX(0);
    void (async () => {
      try {
        await onConfirmRef.current(submitted);
      } catch {
        // Error surfacing is handled by the caller; always release confirmInFlightRef.
      } finally {
        confirmInFlightRef.current = false;
      }
    })();
  };

  const handleWebPress = () => {
    if (isBlocked) {
      return;
    }
    if (!webArmed) {
      armedAtRef.current = Date.now();
      setWebArmed(true);
      clearArmTimer();
      armTimerRef.current = setTimeout(() => {
        armTimerRef.current = null;
        armedAtRef.current = 0;
        setWebArmed(false);
      }, WEB_ARM_TIMEOUT_MS);
      return;
    }
    if (Date.now() - armedAtRef.current < WEB_ARM_COOLDOWN_MS) {
      return;
    }
    fireConfirm();
  };

  const latestRef = useRef({ isBlocked, maxSlide, fireConfirm });
  latestRef.current = { isBlocked, maxSlide, fireConfirm };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => !latestRef.current.isBlocked,
      onMoveShouldSetPanResponder: (_, gs) => !latestRef.current.isBlocked && Math.abs(gs.dx) > 4,
      onPanResponderMove: (_, gs) => {
        const cur = latestRef.current;
        if (cur.isBlocked) {
          return;
        }
        setOffsetX(Math.max(0, Math.min(gs.dx, cur.maxSlide)));
      },
      onPanResponderRelease: (_, gs) => {
        const cur = latestRef.current;
        if (!cur.isBlocked && gs.dx >= cur.maxSlide * 0.8) {
          cur.fireConfirm();
        } else {
          setOffsetX(0);
        }
      },
      onPanResponderTerminate: () => setOffsetX(0),
    }),
  ).current;

  const accent = danger ? theme.danger : theme.primary;
  const bg = danger ? theme.dangerBg : theme.surfaceAlt;
  const fg = danger ? theme.dangerText : theme.text;

  return (
    <View style={styles.wrap}>
      {requireReason ? (
        <TextInput
          {...ZERO_PHI_TEXT_INPUT_PROPS}
          value={reason}
          onChangeText={setReason}
          placeholder={reasonPlaceholder}
          placeholderTextColor={theme.textMuted}
          editable={!disabled && !busy}
          accessibilityLabel={reasonPlaceholder}
          style={[
            styles.input,
            {
              backgroundColor: theme.surface,
              borderColor: theme.border,
              color: theme.text,
            },
          ]}
        />
      ) : null}

      {Platform.OS === 'web' ? (
        <View style={styles.webWrap}>
          <View style={styles.webRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                webArmed ? `Press again to confirm: ${label}` : `${confirmLabel}: ${label}`
              }
              accessibilityState={{ disabled: isBlocked, busy }}
              disabled={isBlocked}
              onPress={handleWebPress}
              style={[
                styles.webBtn,
                { backgroundColor: isBlocked ? theme.border : accent },
              ]}
            >
              <Text style={[styles.webBtnText, { color: isBlocked ? theme.textMuted : '#ffffff' }]}>
                {busy
                  ? 'Working...'
                  : webArmed
                    ? `Press again to confirm: ${label}`
                    : `${confirmLabel}: ${label}`}
              </Text>
            </Pressable>
            {webArmed ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Cancel: ${label}`}
                onPress={resetWebArm}
                style={[
                  styles.webCancelBtn,
                  { borderColor: theme.border, backgroundColor: theme.surface },
                ]}
              >
                <Text style={[styles.webCancelText, { color: theme.text }]}>Cancel</Text>
              </Pressable>
            ) : null}
          </View>
          {webArmed ? (
            <Text
              accessibilityLiveRegion="polite"
              style={[styles.webLiveHint, { color: theme.textMuted }]}
            >
              Confirmation armed for {label}. Press again to confirm or press Escape to cancel.
            </Text>
          ) : null}
        </View>
      ) : (
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={`${confirmLabel}: ${label}`}
          accessibilityState={{ disabled: isBlocked, busy }}
          accessibilityActions={[{ name: 'activate', label: confirmLabel }]}
          onAccessibilityAction={(e) => {
            if (e.nativeEvent.actionName === 'activate') {
              fireConfirm();
            }
          }}
          onLayout={(e) => setTrackWidth(e.nativeEvent.layout.width)}
          style={[
            styles.track,
            {
              backgroundColor: bg,
              borderColor: isBlocked ? theme.border : accent,
              opacity: isBlocked ? 0.55 : 1,
            },
          ]}
        >
          <Text style={[styles.trackLabel, { color: fg }]} numberOfLines={1}>
            {busy ? 'Working...' : `Slide to ${label}`}
          </Text>
          <View
            {...panResponder.panHandlers}
            style={[
              styles.thumb,
              {
                backgroundColor: accent,
                transform: [{ translateX: offsetX }],
              },
            ]}
          >
            <Text style={styles.thumbGlyph}>{'>>'}</Text>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: 8,
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  track: {
    height: 52,
    borderRadius: 999,
    borderWidth: 1,
    justifyContent: 'center',
    paddingHorizontal: 4,
    overflow: 'hidden',
  },
  trackLabel: {
    textAlign: 'center',
    fontSize: 13,
    fontWeight: '600',
    paddingLeft: 48,
    paddingRight: 16,
  },
  thumb: {
    position: 'absolute',
    left: 4,
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: THUMB_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbGlyph: {
    color: '#ffffff',
    fontWeight: '800',
    fontSize: 14,
  },
  webWrap: {
    gap: 4,
  },
  webRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  webBtn: {
    alignSelf: 'flex-start',
    minWidth: 180,
    height: 44,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  webLiveHint: {
    fontSize: 12,
  },
  webBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
  webCancelBtn: {
    height: 44,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  webCancelText: {
    fontSize: 13,
    fontWeight: '600',
  },
});
