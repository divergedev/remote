import React, { useEffect, useMemo, useState } from 'react';
import { AppState, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import * as Linking from 'expo-linking';
import { StatusBar } from 'expo-status-bar';
import { QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  createRemoteQueryClient,
  PrivacyVeil,
  RemoteAppProvider,
  resolveOriginFirstDeepLink,
  usePluginRegistry,
  useRemoteApp,
  useSessionStore,
  useTheme,
  type RemotePlugin,
} from '@divergedev/remote-core';

export interface RemoteRootLayoutProps {
  appName: string;
  plugins: RemotePlugin[];
}

function PluginRootBridges() {
  const registry = usePluginRegistry();
  const bridges = registry.getRootBridges();
  return (
    <>
      {bridges.map((Bridge, idx) => (
        <Bridge key={idx} />
      ))}
    </>
  );
}

function RemoteShell() {
  const router = useRouter();
  const theme = useTheme();
  const { appName } = useRemoteApp();
  const queryClient = useMemo(() => createRemoteQueryClient(), []);
  const [deepLinkError, setDeepLinkError] = useState<string | null>(null);

  const activeCellUrl = useSessionStore((s) => s.activeCellUrl);
  const sessionEpoch = useSessionStore((s) => s.sessionEpoch);
  const privacyVeilVisible = useSessionStore((s) => s.privacyVeilVisible);
  const biometricLocked = useSessionStore((s) => s.biometricLocked);
  const markBackgrounded = useSessionStore((s) => s.markBackgrounded);
  const markForegrounded = useSessionStore((s) => s.markForegrounded);
  const setBiometricLocked = useSessionStore((s) => s.setBiometricLocked);

  useEffect(() => {
    if (Platform.OS === 'web') {
      return;
    }
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        const hasSession = Boolean(useSessionStore.getState().activeCellUrl);
        markForegrounded(Date.now(), hasSession);
      } else {
        markBackgrounded(Date.now());
      }
    });
    return () => sub.remove();
  }, [markBackgrounded, markForegrounded]);

  useEffect(() => {
    if (Platform.OS === 'web') {
      return;
    }
    let active = true;
    let mod: typeof import('expo-screen-capture') | null = null;
    void import('expo-screen-capture')
      .then((screenCapture) => {
        if (!active) {
          return;
        }
        mod = screenCapture;
        return screenCapture.preventScreenCaptureAsync();
      })
      .catch(() => {
        // Ignore on unsupported simulators or environments lacking native module support.
      });
    return () => {
      active = false;
      if (mod) {
        void mod.allowScreenCaptureAsync().catch(() => {});
      }
    };
  }, []);

  useEffect(() => {
    const handleUrl = (url: string | null) => {
      if (!url) {
        return;
      }
      const state = useSessionStore.getState();
      const res = resolveOriginFirstDeepLink(url, state.pairedCells);
      if (!res.ok) {
        if (res.error === 'OAuth callback handled by auth session.') {
          return;
        }
        setDeepLinkError(res.error);
        return;
      }
      setDeepLinkError(null);
      const currentActive = state.getActiveCell();
      const cellIdMismatch =
        Boolean(currentActive?.cellId && res.cell.cellId) &&
        currentActive?.cellId !== res.cell.cellId;
      if (state.activeCellUrl !== res.cell.apiBaseUrl || cellIdMismatch) {
        state.switchCell(res.cell.apiBaseUrl, queryClient);
      }
      let nextPath = res.targetPath;
      const query = new URLSearchParams();
      if (nextPath.startsWith('/incidents/')) {
        const plane = (res.cell.plane ?? 'converge').trim().toLowerCase();
        if (plane === 'converge') {
          query.set('cell', res.cell.apiBaseUrl);
        } else {
          query.set('targetUnverified', '1');
        }
      }
      if (res.params) {
        for (const [k, v] of Object.entries(res.params)) {
          if (!query.has(k)) {
            query.set(k, v);
          }
        }
      }
      const qs = query.toString();
      if (qs) {
        nextPath = `${nextPath}?${qs}`;
      }
      router.push(nextPath as never);
    };

    void Linking.getInitialURL().then(handleUrl);
    const sub = Linking.addEventListener('url', ({ url }) => handleUrl(url));
    return () => sub.remove();
  }, [queryClient, router]);

  const handleUnlock = async () => {
    if (Platform.OS === 'web') {
      setBiometricLocked(false);
      return;
    }
    try {
      const LocalAuth = await import('expo-local-authentication');
      const hasHw = await LocalAuth.hasHardwareAsync();
      const enrolled = await LocalAuth.isEnrolledAsync();
      if (!hasHw || !enrolled) {
        setBiometricLocked(false);
        return;
      }
      const result = await LocalAuth.authenticateAsync({
        promptMessage: `Unlock ${appName}`,
      });
      if (result.success) {
        setBiometricLocked(false);
      }
    } catch {
      // Remain locked if biometric prompt fails unexpectedly.
    }
  };

  const sessionKey = `${activeCellUrl ?? 'web'}:${sessionEpoch}`;

  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <PluginRootBridges />
        <StatusBar style={theme.isDark ? 'light' : 'dark'} />
        <View key={sessionKey} style={[styles.root, { backgroundColor: theme.bg }]}>
          <Stack
            screenOptions={{
              headerStyle: { backgroundColor: theme.surface },
              headerTintColor: theme.text,
              contentStyle: { backgroundColor: theme.bg },
            }}
          >
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen name="pair" options={{ title: 'Cells & Pairing' }} />
            <Stack.Screen name="missions/[id]" options={{ title: 'Mission Workspace' }} />
            <Stack.Screen name="runs/[id]" options={{ title: 'Run Workbench' }} />
            <Stack.Screen name="incidents/[id]" options={{ title: 'Incident War Room' }} />
          </Stack>
          {deepLinkError ? (
            <View
              accessibilityRole="alert"
              style={[
                styles.deepLinkToast,
                { backgroundColor: theme.dangerBg, borderColor: theme.danger },
              ]}
            >
              <Text style={[styles.deepLinkToastText, { color: theme.dangerText }]}>
                Invalid deep link: {deepLinkError}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Dismiss deep link error"
                onPress={() => setDeepLinkError(null)}
                style={styles.deepLinkDismiss}
              >
                <Text style={[styles.deepLinkDismissText, { color: theme.dangerText }]}>
                  Dismiss
                </Text>
              </Pressable>
            </View>
          ) : null}
          <PrivacyVeil
            visible={privacyVeilVisible}
            locked={biometricLocked}
            onUnlock={handleUnlock}
          />
        </View>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

export function RemoteRootLayout({ appName, plugins }: RemoteRootLayoutProps) {
  return (
    <RemoteAppProvider appName={appName} plugins={plugins}>
      <RemoteShell />
    </RemoteAppProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  deepLinkToast: {
    position: 'absolute',
    bottom: 20,
    left: 16,
    right: 16,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    zIndex: 100,
  },
  deepLinkToastText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
  },
  deepLinkDismiss: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  deepLinkDismissText: {
    fontSize: 12,
    fontWeight: '700',
  },
});
