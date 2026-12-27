import React from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../theme/tokens';

export interface PrivacyVeilProps {
  visible: boolean;
  locked: boolean;
  onUnlock: () => void | Promise<void>;
  appName?: string;
  lockReason?: string | null;
  errorMessage?: string | null;
  onOpenSettings?: () => void;
  onSignOut?: () => void | Promise<void>;
}

export function PrivacyVeil({
  visible,
  locked,
  onUnlock,
  appName = 'Converge',
  lockReason,
  errorMessage,
  onOpenSettings,
  onSignOut,
}: PrivacyVeilProps) {
  const theme = useTheme();
  if (!visible && !locked) {
    return null;
  }

  return (
    <View
      accessibilityRole="alert"
      accessibilityLabel={`${appName} session protected`}
      style={[styles.overlay, { backgroundColor: theme.bg }]}
    >
      <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>
        {appName}
      </Text>
      <Text style={[styles.subtitle, { color: theme.textMuted }]}>
        {locked
          ? lockReason || 'Session locked after inactivity.'
          : 'Content hidden while app is inactive.'}
      </Text>
      {errorMessage ? (
        <View
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
          style={[
            styles.errBox,
            { backgroundColor: theme.dangerBg, borderColor: theme.danger },
          ]}
        >
          <Text style={[styles.errText, { color: theme.dangerText }]}>{errorMessage}</Text>
        </View>
      ) : null}
      {locked && Platform.OS !== 'web' ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Unlock with biometrics"
          onPress={() => void onUnlock()}
          style={[styles.btn, { backgroundColor: theme.primary }]}
        >
          <Text style={[styles.btnText, { color: theme.primaryText }]}>Unlock Session</Text>
        </Pressable>
      ) : null}
      {locked && errorMessage && Platform.OS !== 'web' && onOpenSettings ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open device settings to enroll biometrics"
          onPress={onOpenSettings}
          style={[styles.secondaryBtn, { borderColor: theme.border, backgroundColor: theme.surface }]}
        >
          <Text style={[styles.secondaryBtnText, { color: theme.text }]}>Open Device Settings</Text>
        </Pressable>
      ) : null}
      {locked && errorMessage && onSignOut ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Sign out"
          onPress={() => void onSignOut()}
          style={[styles.secondaryBtn, { borderColor: theme.danger, backgroundColor: theme.surface }]}
        >
          <Text style={[styles.secondaryBtnText, { color: theme.dangerText }]}>Sign Out</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 9999,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 12,
  },
  title: {
    fontSize: 28,
    fontWeight: '700',
  },
  subtitle: {
    fontSize: 15,
    textAlign: 'center',
  },
  errBox: {
    maxWidth: 420,
    width: '100%',
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  errText: {
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    fontWeight: '600',
  },
  btn: {
    marginTop: 8,
    minHeight: 44,
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  btnText: {
    fontSize: 15,
    fontWeight: '700',
  },
  secondaryBtn: {
    minHeight: 44,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderWidth: 1,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
});
