import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import * as Linking from 'expo-linking';
import { StatusBar } from 'expo-status-bar';
import { QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  applyManagedOrgConfig,
  createRemoteQueryClient,
  fetchAndVerifySignedOrgConfig,
  parseRawManagedAppConfig,
  PrivacyVeil,
  RemoteAppProvider,
  resolveOriginFirstDeepLink,
  usePluginRegistry,
  useRemoteApp,
  useSessionStore,
  useTheme,
  type RemotePlugin,
} from '@divergedev/remote-core';
import {
  getManagedAppConfig,
  subscribeManagedAppConfig,
  verifyEd25519Native,
  type RawManagedAppConfig,
} from '@divergedev/remote-mdm-config';

const ROUTE_RESERVED_QUERY_KEYS = new Set([
  'cell',
  'targetunverified',
  'id',
  'pluginid',
  'path',
  'screen',
  'params',
  '__proto__',
  'constructor',
  'prototype',
]);

const CONTEXT_NOTICE_DURATION_MS = 4_000;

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

function RemoteShellInner() {
  const router = useRouter();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { appName } = useRemoteApp();
  const queryClient = useMemo(() => createRemoteQueryClient(), []);
  const [deepLinkError, setDeepLinkError] = useState<string | null>(null);
  const [contextNotice, setContextNotice] = useState<string | null>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const activeCellUrl = useSessionStore((s) => s.activeCellUrl);
  const sessionEpoch = useSessionStore((s) => s.sessionEpoch);
  const storeContextNotice = useSessionStore((s) => s.contextNotice);
  const setStoreContextNotice = useSessionStore((s) => s.setContextNotice);
  const privacyVeilVisible = useSessionStore((s) => s.privacyVeilVisible);
  const biometricLocked = useSessionStore((s) => s.biometricLocked);
  const mdmBootstrapError = useSessionStore((s) => s.mdmBootstrapError);
  const markBackgrounded = useSessionStore((s) => s.markBackgrounded);
  const markForegrounded = useSessionStore((s) => s.markForegrounded);
  const setBiometricLocked = useSessionStore((s) => s.setBiometricLocked);

  const showContextNotice = (msg: string) => {
    setContextNotice(msg);
    if (noticeTimerRef.current !== null) {
      clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = setTimeout(() => {
      noticeTimerRef.current = null;
      setContextNotice(null);
    }, CONTEXT_NOTICE_DURATION_MS);
  };

  useEffect(() => {
    if (!storeContextNotice) {
      return;
    }
    const t = setTimeout(() => {
      setStoreContextNotice(null);
    }, CONTEXT_NOTICE_DURATION_MS);
    return () => clearTimeout(t);
  }, [setStoreContextNotice, storeContextNotice]);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web') {
      return;
    }
    let cancelled = false;

    const reconcileMdm = async (raw: RawManagedAppConfig | null) => {
      if (!raw || cancelled) {
        return;
      }
      const store = useSessionStore.getState();
      try {
        const parsed = parseRawManagedAppConfig(raw, { isDev: __DEV__ });
        store.setMdmPolicy(parsed.policy);
        if (parsed.configUrl) {
          const verified = await fetchAndVerifySignedOrgConfig({
            expectedConfigUrl: parsed.configUrl,
            pinnedKeys: parsed.pinnedKeys,
            requireFipsNativeCrypto: parsed.policy.requireFipsNativeCrypto,
            nativeVerifier: verifyEd25519Native,
            isDev: __DEV__,
          });
          if (cancelled) {
            return;
          }
          await applyManagedOrgConfig({
            source: 'mdm',
            verified,
            queryClient,
            mdmPolicy: parsed.policy,
            validationOpts: { isDev: __DEV__ },
          });
        }
        if (!cancelled) {
          store.setMdmBootstrapError(null);
        }
      } catch (err) {
        if (!cancelled) {
          store.setMdmBootstrapError(
            err instanceof Error ? err.message : 'MDM managed configuration verification failed.',
          );
        }
      }
    };

    void reconcileMdm(getManagedAppConfig());
    const unsub = subscribeManagedAppConfig((nextRaw) => {
      void reconcileMdm(nextRaw);
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [queryClient]);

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
      const cellLabel = res.cell.displayName || res.cell.cellRegion.toUpperCase();
      if (state.activeCellUrl !== res.cell.apiBaseUrl) {
        state.switchCell(res.cell.apiBaseUrl, queryClient);
        showContextNotice(
          cellIdMismatch
            ? `Switched to ${cellLabel} (cell identity updated)`
            : `Switched to ${cellLabel}`,
        );
      } else if (cellIdMismatch) {
        showContextNotice(`Cell identity changed for ${cellLabel}`);
      }
      let nextPath = res.targetPath;
      const query = new URLSearchParams();
      if (
        nextPath.startsWith('/incidents/') ||
        nextPath.startsWith('/missions/') ||
        nextPath.startsWith('/runs/')
      ) {
        const plane = (res.cell.plane ?? 'converge').trim().toLowerCase();
        if (nextPath.startsWith('/incidents/') && plane === 'converge') {
          query.set('cell', res.cell.apiBaseUrl);
        } else if (plane !== 'converge') {
          query.set('targetUnverified', '1');
        }
      }
      if (res.params) {
        for (const [k, v] of Object.entries(res.params)) {
          if (!ROUTE_RESERVED_QUERY_KEYS.has(k.toLowerCase()) && !query.has(k)) {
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
        if (useSessionStore.getState().orgPolicy.requireBiometricUnlock) {
          setBiometricLocked(true);
          showContextNotice('Biometric unlock is required by your organization policy.');
          return;
        }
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
  const toastBottom = Platform.OS === 'web' ? 20 : Math.max(insets.bottom, 12) + 64;

  return (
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
        {mdmBootstrapError ? (
          <View
            accessibilityRole="alert"
            accessibilityLiveRegion="assertive"
            style={[
              styles.deepLinkToast,
              {
                bottom: toastBottom,
                backgroundColor: theme.dangerBg,
                borderColor: theme.danger,
              },
            ]}
          >
            <Text numberOfLines={3} style={[styles.deepLinkToastText, { color: theme.dangerText }]}>
              MDM policy error (fail-closed): {mdmBootstrapError}
            </Text>
          </View>
        ) : null}
        {(contextNotice || storeContextNotice) && !deepLinkError && !mdmBootstrapError ? (
          <View
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            style={[
              styles.deepLinkToast,
              {
                bottom: toastBottom,
                backgroundColor: theme.surfaceAlt,
                borderColor: theme.primary,
              },
            ]}
          >
            <Text numberOfLines={2} style={[styles.deepLinkToastText, { color: theme.text }]}>
              {contextNotice ?? storeContextNotice}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Dismiss context switch notice"
              onPress={() => {
                setContextNotice(null);
                setStoreContextNotice(null);
              }}
              style={styles.deepLinkDismiss}
            >
              <Text style={[styles.deepLinkDismissText, { color: theme.primary }]}>Dismiss</Text>
            </Pressable>
          </View>
        ) : null}
        {deepLinkError ? (
          <View
            accessibilityRole="alert"
            style={[
              styles.deepLinkToast,
              {
                bottom: toastBottom,
                backgroundColor: theme.dangerBg,
                borderColor: theme.danger,
              },
            ]}
          >
            <Text
              numberOfLines={2}
              style={[styles.deepLinkToastText, { color: theme.dangerText }]}
            >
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
  );
}

function RemoteShell() {
  return (
    <SafeAreaProvider>
      <RemoteShellInner />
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
