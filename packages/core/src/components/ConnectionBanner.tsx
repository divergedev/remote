import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { ParsedConvergeError } from '../api/errors';
import { useTheme } from '../theme/tokens';
import { sanitizeDisplayText } from '../types/cell';

export interface ConnectionBannerProps {
  error: ParsedConvergeError | null;
  extraErrors?: ParsedConvergeError[];
  actionLabelOverride?: string;
  onAction?: () => void;
  onDismiss?: () => void;
}

export function ConnectionBanner({
  error,
  extraErrors = [],
  actionLabelOverride,
  onAction,
  onDismiss,
}: ConnectionBannerProps) {
  const theme = useTheme();
  const [sheetOpen, setSheetOpen] = useState(false);

  if (!error) {
    return null;
  }

  const isWarn =
    error.kind === 'FRESH_AUTH_REQUIRED' ||
    error.kind === 'PASSKEY_REQUIRED' ||
    error.kind === 'RATE_LIMITED' ||
    error.kind === 'UNAUTHENTICATED';
  const bg = isWarn ? theme.warnBg : theme.dangerBg;
  const fg = isWarn ? theme.warnText : theme.dangerText;
  const border = isWarn ? theme.warn : theme.danger;

  let actionLabel: string | null = actionLabelOverride ?? null;
  let actionA11yLabel: string | null = actionLabelOverride ?? null;
  if (!actionLabel) {
    if (error.requiresPasskey) {
      actionLabel = 'Verify Passkey';
      actionA11yLabel = 'Verify Passkey';
    } else if (error.requiresStepUp) {
      actionLabel = 'Re-auth';
      actionA11yLabel = 'Re-authenticate';
    } else if (error.retryable) {
      actionLabel = 'Retry';
      actionA11yLabel = 'Retry';
    }
  }

  const extraCount = extraErrors.length;

  return (
    <>
      <View
        accessibilityRole="alert"
        style={[styles.banner, { backgroundColor: bg, borderColor: border }]}
      >
        <View style={styles.copy}>
          <Text style={[styles.message, { color: fg }]} numberOfLines={1}>
            {sanitizeDisplayText(error.message || error.kind)}
          </Text>
        </View>
        <View style={styles.actions}>
          {extraCount > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`View ${extraCount + 1} alerts`}
              onPress={() => setSheetOpen(true)}
              style={[styles.overflowBtn, { borderColor: border, backgroundColor: theme.surface }]}
            >
              <Text style={[styles.btnText, { color: fg }]}>+{extraCount}</Text>
            </Pressable>
          ) : null}
          {actionLabel && onAction ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={actionA11yLabel ?? actionLabel}
              onPress={onAction}
              style={[styles.btn, { borderColor: border, backgroundColor: theme.surface }]}
            >
              <Text style={[styles.btnText, { color: theme.text }]}>{actionLabel}</Text>
            </Pressable>
          ) : null}
          {onDismiss ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Dismiss alert"
              onPress={onDismiss}
              style={styles.dismiss}
            >
              <Text style={[styles.btnText, { color: fg }]}>×</Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      {extraCount > 0 ? (
        <Modal
          visible={sheetOpen}
          transparent
          animationType="slide"
          onRequestClose={() => setSheetOpen(false)}
        >
          <View style={styles.sheetBackdrop}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close alerts sheet"
              onPress={() => setSheetOpen(false)}
              style={StyleSheet.absoluteFill}
            />
            <View
              role="dialog"
              aria-modal={true}
              style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border }]}
            >
              <Text style={[styles.sheetTitle, { color: theme.text }]}>
                Active Alerts ({extraCount + 1})
              </Text>
              <ScrollView contentContainerStyle={styles.sheetList}>
                {[error, ...extraErrors].map((item, idx) => (
                  <View
                    key={`${item.kind}-${item.cellUrl ?? idx}`}
                    style={[styles.alertCard, { backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}
                  >
                    <Text style={[styles.alertKind, { color: theme.text }]}>{item.kind}</Text>
                    <Text style={[styles.alertMsg, { color: theme.textMuted }]}>
                      {sanitizeDisplayText(item.message)}
                    </Text>
                  </View>
                ))}
              </ScrollView>
              <Pressable
                accessibilityRole="button"
                onPress={() => setSheetOpen(false)}
                style={[styles.closeBtn, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}
              >
                <Text style={[styles.btnText, { color: theme.text }]}>Close</Text>
              </Pressable>
            </View>
          </View>
        </Modal>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderWidth: 1,
    borderRadius: 10,
    marginBottom: 8,
    minHeight: 40,
    maxHeight: 52,
  },
  copy: {
    flex: 1,
    minWidth: 0,
  },
  message: {
    fontSize: 12,
    fontWeight: '600',
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  overflowBtn: {
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
  },
  btn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    minHeight: 36,
    minWidth: 36,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 6,
    borderWidth: 1,
  },
  btnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  dismiss: {
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  sheetBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  sheet: {
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderWidth: 1,
    padding: 16,
    gap: 10,
    maxHeight: '70%',
  },
  sheetTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  sheetList: {
    gap: 8,
  },
  alertCard: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    gap: 2,
  },
  alertKind: {
    fontSize: 12,
    fontWeight: '700',
  },
  alertMsg: {
    fontSize: 12,
  },
  closeBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
});
