import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import * as Linking from 'expo-linking';
import { StatusBar } from 'expo-status-bar';
import { QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  applyManagedOrgConfig,
  createRemoteQueryClient,
  extractDefensiveMdmLockPolicy,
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
  const registry = usePluginRegistry();
  const queryClient = useMemo(() => createRemoteQueryClient(), []);
  const [deepLinkError, setDeepLinkError] = useState<string | null>(null);
  const [contextNotice, setContextNotice] = useState<string | null>(null);
  const [biometricError, setBiometricError] = useState<string | null>(null);
  const [biometricEnrollmentRequired, setBiometricEnrollmentRequired] = useState(false);
  const [showMdmDetails, setShowMdmDetails] = useState(false);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mdmRunIdRef = useRef(0);
  const coldStartBiometricEvaluatedRef = useRef(false);
  const reconcileMdmRef = useRef<((raw: RawManagedAppConfig | null, isLiveUpdate: boolean) => Promise<void>) | null>(null);

  const activeCellUrl = useSessionStore((s) => s.activeCellUrl);
  const sessionEpoch = useSessionStore((s) => s.sessionEpoch);
  const storeContextNotice = useSessionStore((s) => s.contextNotice);
  const setStoreContextNotice = useSessionStore((s) => s.setContextNotice);
  const privacyVeilVisible = useSessionStore((s) => s.privacyVeilVisible);
  const biometricLocked = useSessionStore((s) => s.biometricLocked);
  const mdmStatus = useSessionStore((s) => s.mdmStatus);
  const mdmBootstrapError = useSessionStore((s) => s.mdmBootstrapError);
  const markBackgrounded = useSessionStore((s) => s.markBackgrounded);
  const markForegrounded = useSessionStore((s) => s.markForegrounded);
  const setBiometricLocked = useSessionStore((s) => s.setBiometricLocked);
  const signOut = useSessionStore((s) => s.signOut);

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

    const reconcileMdm = async (raw: RawManagedAppConfig | null, isLiveUpdate: boolean) => {
      if (!raw || cancelled) {
        return;
      }
      const runId = ++mdmRunIdRef.current;
      const isStale = () => cancelled || mdmRunIdRef.current !== runId;
      const store = useSessionStore.getState();
      const prevOrgPolicy = store.orgPolicy;
      store.setMdmStatus('loading');
      try {
        const parsed = parseRawManagedAppConfig(raw, { isDev: __DEV__ });
        if (isStale()) {
          return;
        }
        const effectiveRequireFips = Boolean(
          prevOrgPolicy.requireFipsNativeCrypto || parsed.policy.requireFipsNativeCrypto,
        );
        store.setMdmPolicy(parsed.policy);
        if (
          !coldStartBiometricEvaluatedRef.current &&
          (parsed.policy.requireBiometricUnlock === true || prevOrgPolicy.requireBiometricUnlock === true) &&
          useSessionStore.getState().pairedCells.length > 0
        ) {
          coldStartBiometricEvaluatedRef.current = true;
          useSessionStore.getState().setBiometricLocked(true);
        }
        if (parsed.configUrl) {
          const verified = await fetchAndVerifySignedOrgConfig({
            expectedConfigUrl: parsed.configUrl,
            pinnedKeys: parsed.pinnedKeys,
            requireFipsNativeCrypto: effectiveRequireFips,
            nativeVerifier: verifyEd25519Native,
            commitSerial: false,
            isDev: __DEV__,
          });
          if (isStale()) {
            return;
          }
          await applyManagedOrgConfig({
            source: 'mdm',
            verified,
            queryClient,
            mdmPolicy: parsed.policy,
            validationOpts: { isDev: __DEV__ },
            announceUpdate: isLiveUpdate,
            onUnpairCell: async (cell) => {
              await Promise.allSettled(
                registry.getPlugins().map((plugin) => plugin.onCellUnpair?.(cell)),
              );
            },
          });
          if (isStale()) {
            return;
          }
          await verified.commitSerial();
        }
        if (!isStale()) {
          store.setMdmBootstrapError(null);
          store.setMdmStatus('ready');
          if (!coldStartBiometricEvaluatedRef.current) {
            coldStartBiometricEvaluatedRef.current = true;
            const latest = useSessionStore.getState();
            if (latest.orgPolicy.requireBiometricUnlock === true && latest.pairedCells.length > 0) {
              latest.setBiometricLocked(true);
            }
          }
        }
      } catch (err) {
        if (!isStale()) {
          const defensive = extractDefensiveMdmLockPolicy(raw);
          store.setMdmPolicy({
            ...defensive,
            ...(prevOrgPolicy.requireBiometricUnlock ? { requireBiometricUnlock: true } : {}),
            ...(prevOrgPolicy.requireFipsNativeCrypto ? { requireFipsNativeCrypto: true } : {}),
            ...(prevOrgPolicy.disableClipboard ? { disableClipboard: true } : {}),
            ...(prevOrgPolicy.disableExternalLinks ? { disableExternalLinks: true } : {}),
          });
          store.setMdmStatus('error');
          store.setMdmBootstrapError(
            err instanceof Error ? err.message : 'MDM managed configuration verification failed.',
          );
        }
      }
    };

    reconcileMdmRef.current = reconcileMdm;
    void reconcileMdm(getManagedAppConfig(), false);
    const unsub = subscribeManagedAppConfig((nextRaw) => {
      void reconcileMdm(nextRaw, true);
    });
    return () => {
      cancelled = true;
      reconcileMdmRef.current = null;
      unsub();
    };
  }, [queryClient, registry]);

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
    if (Platform.OS === 'web') {
      return;
    }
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
          setBiometricEnrollmentRequired(true);
          setBiometricError(
            'Biometric unlock is required by your organization policy. Enroll Face ID, Touch ID, or a device biometric lock in Device Settings, or sign out and contact IT.',
          );
          return;
        }
        setBiometricEnrollmentRequired(false);
        setBiometricError(null);
        setBiometricLocked(false);
        return;
      }
      const result = await LocalAuth.authenticateAsync({
        promptMessage: `Unlock ${appName}`,
      });
      if (result.success) {
        setBiometricEnrollmentRequired(false);
        setBiometricError(null);
        setBiometricLocked(false);
      } else {
        setBiometricEnrollmentRequired(false);
        setBiometricError('Biometric authentication was canceled or failed. Try again or sign out.');
      }
    } catch {
      setBiometricEnrollmentRequired(false);
      setBiometricError('Biometric authentication failed or was canceled. Try again or sign out.');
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
            style={[styles.mdmGateOverlay, { backgroundColor: theme.bg }]}
          >
            <Text accessibilityRole="header" style={[styles.mdmGateTitle, { color: theme.text }]}>
              Organization Configuration Unavailable
            </Text>
            <Text style={[styles.mdmGateSubtitle, { color: theme.textMuted }]}>
              This device could not verify your organization&apos;s managed configuration. Access is
              paused to protect organization data. Contact your IT administrator if this persists.
            </Text>
            <View
              style={[
                styles.mdmGateActions,
              ]}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Retry loading organization configuration"
                accessibilityState={{
                  disabled: mdmStatus === 'loading',
                  busy: mdmStatus === 'loading',
                }}
                disabled={mdmStatus === 'loading'}
                onPress={() => {
                  void reconcileMdmRef.current?.(getManagedAppConfig(), false);
                }}
                style={[
                  styles.mdmGatePrimaryBtn,
                  {
                    backgroundColor: mdmStatus === 'loading' ? theme.surfaceAlt : theme.primary,
                    borderColor: theme.border,
                    borderWidth: mdmStatus === 'loading' ? 1 : 0,
                    flexDirection: 'row',
                    gap: 8,
                  },
                ]}
              >
                {mdmStatus === 'loading' ? (
                  <ActivityIndicator size="small" color={theme.textMuted} />
                ) : null}
                <Text
                  style={[
                    styles.mdmGatePrimaryBtnText,
                    { color: mdmStatus === 'loading' ? theme.textMuted : theme.primaryText },
                  ]}
                >
                  {mdmStatus === 'loading' ? 'Retrying…' : 'Retry'}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  showMdmDetails ? 'Hide technical details' : 'Show technical details'
                }
                onPress={() => setShowMdmDetails((prev) => !prev)}
                style={[
                  styles.mdmGateSecondaryBtn,
                  { borderColor: theme.border, backgroundColor: theme.surface },
                ]}
              >
                <Text style={[styles.mdmGateSecondaryBtnText, { color: theme.text }]}>
                  {showMdmDetails ? 'Hide technical details' : 'Show technical details'}
                </Text>
              </Pressable>
            </View>
            {showMdmDetails ? (
              <ScrollView
                style={[
                  styles.mdmDetailsBox,
                  styles.mdmDetailsScroll,
                  { backgroundColor: theme.dangerBg, borderColor: theme.danger },
                ]}
                contentContainerStyle={styles.mdmDetailsContent}
              >
                <Text style={[styles.mdmDetailsText, { color: theme.dangerText }]}>
                  {mdmBootstrapError}
                </Text>
              </ScrollView>
            ) : null}
          </View>
        ) : null}
        {mdmStatus === 'loading' && !mdmBootstrapError && !deepLinkError ? (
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
            <ActivityIndicator size="small" color={theme.primary} />
            <Text style={[styles.deepLinkToastText, { color: theme.text }]}>
              Syncing organization configuration…
            </Text>
          </View>
        ) : null}
        {(contextNotice || storeContextNotice) && !deepLinkError && !mdmBootstrapError && mdmStatus !== 'loading' ? (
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
            <Text numberOfLines={3} style={[styles.deepLinkToastText, { color: theme.text }]}>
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
        {deepLinkError && !mdmBootstrapError ? (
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
          appName={appName}
          lockReason={biometricEnrollmentRequired ? 'Biometric enrollment required.' : null}
          errorMessage={biometricError}
          onOpenSettings={
            biometricEnrollmentRequired
              ? () => {
                  if (typeof Linking.openSettings === 'function') {
                    void Linking.openSettings();
                  }
                }
              : undefined
          }
          onSignOut={async () => {
            try {
              await signOut(queryClient);
              setBiometricEnrollmentRequired(false);
              setBiometricError(null);
            } catch {
              setBiometricEnrollmentRequired(false);
              setBiometricError('Sign-out failed. Try again.');
            }
          }}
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
    minHeight: 44,
    paddingHorizontal: 10,
    paddingVertical: 6,
    justifyContent: 'center',
  },
  deepLinkDismissText: {
    fontSize: 12,
    fontWeight: '700',
  },
  mdmGateOverlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 9998,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 14,
  },
  mdmGateTitle: {
    fontSize: 22,
    fontWeight: '700',
    textAlign: 'center',
  },
  mdmGateSubtitle: {
    fontSize: 14,
    lineHeight: 21,
    textAlign: 'center',
    maxWidth: 440,
  },
  mdmGateActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 10,
    marginTop: 4,
  },
  mdmGatePrimaryBtn: {
    minHeight: 44,
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  mdmGatePrimaryBtnText: {
    fontSize: 15,
    fontWeight: '700',
  },
  mdmGateSecondaryBtn: {
    minHeight: 44,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderWidth: 1,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  mdmGateSecondaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
  mdmDetailsBox: {
    maxWidth: 460,
    width: '100%',
    borderWidth: 1,
    borderRadius: 10,
  },
  mdmDetailsContent: {
    padding: 12,
  },
  mdmDetailsScroll: {
    maxHeight: 160,
  },
  mdmDetailsText: {
    fontSize: 12,
    lineHeight: 18,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
});
