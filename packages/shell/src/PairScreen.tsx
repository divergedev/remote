import React, { useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import {
  authAdapter,
  discoverCellConfig,
  discoverPairingBundle,
  discoverV3OrgBundle,
  isLoopbackHost,
  isPairingBundle,
  isPairingV3Bundle,
  logicalKeyFor,
  parsePairingInput,
  QrScannerPanel,
  regionBadgeColors,
  usePluginRegistry,
  useSessionStore,
  useTheme,
  ZERO_PHI_TEXT_INPUT_PROPS,
  type CellConfig,
} from '@divergedev/remote-core';

interface PendingTrustConfirmation {
  isBundle: boolean;
  orgLabel?: string;
  cells: CellConfig[];
}

function moduleOrgRegionKey(cell: CellConfig): string {
  const org = (cell.orgId ?? 'default').trim().toLowerCase() || 'default';
  const mod = (cell.moduleId ?? cell.id ?? '').trim().toLowerCase();
  const region = cell.cellRegion.trim().toLowerCase();
  return `${org}\0${mod}\0${region}`;
}

function findRegionConflict(existing: CellConfig[], candidate: CellConfig): CellConfig | undefined {
  const normRegion = candidate.cellRegion.trim().toLowerCase();
  const normPlane = (candidate.plane ?? 'converge').trim().toLowerCase();
  const candLogicalKey = candidate.logicalKey || logicalKeyFor(candidate);
  return existing.find((c) => {
    if (c.apiBaseUrl === candidate.apiBaseUrl) {
      return false;
    }
    if ((c.logicalKey || logicalKeyFor(c)) === candLogicalKey) {
      return true;
    }
    const cPlane = (c.plane ?? 'converge').trim().toLowerCase();
    if (normPlane === 'module' && cPlane === 'module') {
      return moduleOrgRegionKey(c) === moduleOrgRegionKey(candidate);
    }
    const bothHaveDistinctCellId =
      Boolean(c.cellId?.trim()) &&
      Boolean(candidate.cellId?.trim()) &&
      c.cellId!.trim().toLowerCase() !== candidate.cellId!.trim().toLowerCase();
    return cPlane === normPlane && c.cellRegion.trim().toLowerCase() === normRegion && !bothHaveDistinctCellId;
  });
}

function existingCellRequiresReauth(candidate: CellConfig, existing: CellConfig): boolean {
  return (
    existing.issuer !== candidate.issuer ||
    existing.mobileClientId !== candidate.mobileClientId ||
    existing.redirectUri !== candidate.redirectUri ||
    (existing.plane ?? 'converge').trim().toLowerCase() !==
      (candidate.plane ?? 'converge').trim().toLowerCase()
  );
}

async function rollbackTemporarySignIns(
  signedIn: CellConfig[],
  alreadyPairedUrls: Set<string>,
): Promise<string | null> {
  const toClear = signedIn.filter((c) => !alreadyPairedUrls.has(c.apiBaseUrl));
  if (toClear.length === 0) {
    return null;
  }
  const results = await Promise.allSettled(toClear.map((c) => authAdapter.signOut(c)));
  const failedUrls = results
    .map((res, idx) => (res.status === 'rejected' ? toClear[idx].apiBaseUrl : null))
    .filter((u): u is string => u !== null);
  if (failedUrls.length === 0) {
    return null;
  }
  return `Failed to clear temporary credentials for: ${failedUrls.join(', ')}.`;
}

export function PairScreen() {
  const theme = useTheme();
  const router = useRouter();
  const qc = useQueryClient();
  const registry = usePluginRegistry();

  const pairedCells = useSessionStore((s) => s.pairedCells);
  const activeCellUrl = useSessionStore((s) => s.activeCellUrl);
  const addOrUpdateCell = useSessionStore((s) => s.addOrUpdateCell);
  const addOrUpdateCells = useSessionStore((s) => s.addOrUpdateCells);
  const switchCell = useSessionStore((s) => s.switchCell);
  const removeCell = useSessionStore((s) => s.removeCell);
  const demoMode = useSessionStore((s) => s.demoMode);
  const orgPolicy = useSessionStore((s) => s.orgPolicy);
  const managedOrgIds = useSessionStore((s) => s.managedOrgIds);
  const mdmLocked = orgPolicy.lockOrgConfig === true;
  const enterDemoMode = useSessionStore((s) => s.enterDemoMode);

  const [input, setInput] = useState('');
  const [devToken, setDevToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [pendingTrust, setPendingTrust] = useState<PendingTrustConfirmation | null>(null);
  const inFlightRef = useRef(false);

  const handleDiscover = async (raw: string) => {
    if (useSessionStore.getState().orgPolicy.lockOrgConfig === true) {
      setError('Manual pairing is disabled by organization MDM policy.');
      return;
    }
    if (inFlightRef.current) {
      return;
    }
    inFlightRef.current = true;
    setError(null);
    setPendingTrust(null);
    setBusy(true);
    try {
      const parsed = parsePairingInput(raw, { isDev: __DEV__ });
      const existingCells = useSessionStore.getState().pairedCells;
      if (isPairingV3Bundle(parsed)) {
        const bundle = await discoverV3OrgBundle(parsed, globalThis.fetch, { isDev: __DEV__ });
        const combined = [...bundle.cells, ...bundle.modules];
        for (const cell of combined) {
          const conflict = findRegionConflict(existingCells, cell);
          if (conflict) {
            const normRegion = cell.cellRegion.trim().toLowerCase();
            const normPlane = (cell.plane ?? 'converge').trim().toLowerCase();
            throw new Error(
              `Cell "${cell.moduleId ?? cell.cellId ?? cell.id}" (${normPlane}/${normRegion}) is already paired to ${conflict.apiBaseUrl}. Remove it before pairing a different origin.`,
            );
          }
          if (__DEV__ && devToken.trim() && isLoopbackHost(new URL(cell.apiBaseUrl).hostname)) {
            cell.devBypassToken = devToken.trim();
          }
        }
        setPendingTrust({ isBundle: true, orgLabel: bundle.orgLabel, cells: combined });
        return;
      }

      if (isPairingBundle(parsed)) {
        const bundle = await discoverPairingBundle(parsed, globalThis.fetch, { isDev: __DEV__ });
        for (const cell of bundle.cells) {
          const conflict = findRegionConflict(existingCells, cell);
          if (conflict) {
            const normRegion = cell.cellRegion.trim().toLowerCase();
            const normPlane = (cell.plane ?? 'converge').trim().toLowerCase();
            throw new Error(
              `Region "${normRegion}" (${normPlane}) is already paired to ${conflict.apiBaseUrl}. Remove that cell before pairing a different origin for the same region.`,
            );
          }
          if (__DEV__ && devToken.trim() && isLoopbackHost(new URL(cell.apiBaseUrl).hostname)) {
            cell.devBypassToken = devToken.trim();
          }
        }
        setPendingTrust({ isBundle: true, orgLabel: bundle.orgLabel, cells: bundle.cells });
        return;
      }

      const cell = await discoverCellConfig(parsed, globalThis.fetch, { isDev: __DEV__ });
      const conflict = findRegionConflict(existingCells, cell);
      if (conflict) {
        const normRegion = cell.cellRegion.trim().toLowerCase();
        const normPlane = (cell.plane ?? 'converge').trim().toLowerCase();
        throw new Error(
          `Region "${normRegion}" (${normPlane}) is already paired to ${conflict.apiBaseUrl}. Remove that cell before pairing a different origin for the same region.`,
        );
      }
      if (__DEV__ && devToken.trim() && isLoopbackHost(new URL(cell.apiBaseUrl).hostname)) {
        cell.devBypassToken = devToken.trim();
      }
      setPendingTrust({ isBundle: false, cells: [cell] });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  };

  const handleConfirmTrust = async () => {
    if (useSessionStore.getState().orgPolicy.lockOrgConfig === true) {
      setPendingTrust(null);
      setError('Manual pairing is disabled by organization MDM policy.');
      return;
    }
    if (!pendingTrust || pendingTrust.cells.length === 0 || inFlightRef.current) {
      return;
    }
    inFlightRef.current = true;
    setError(null);
    setBusy(true);
    const startState = useSessionStore.getState();
    const startEpoch = startState.sessionEpoch;
    const startCellsRevision = startState.cellsRevision;
    const alreadyPairedByUrl = new Map(startState.pairedCells.map((c) => [c.apiBaseUrl, c]));
    const alreadyPairedUrls = new Set(alreadyPairedByUrl.keys());
    const newlySignedIn: CellConfig[] = [];
    const stagedExistingTokens: Array<{
      cell: CellConfig;
      tokens: NonNullable<Awaited<ReturnType<typeof authAdapter.signIn>>>;
    }> = [];
    const hasSessionChanged = () => {
      const current = useSessionStore.getState();
      if (current.sessionEpoch !== startEpoch) {
        return true;
      }
      if (pendingTrust.isBundle && current.cellsRevision !== startCellsRevision) {
        return true;
      }
      return false;
    };
    try {
      if (Platform.OS !== 'web') {
        const newCellsToSignIn: CellConfig[] = [];
        const existingCellsToSignIn: CellConfig[] = [];

        if (pendingTrust.isBundle) {
          for (const cell of pendingTrust.cells) {
            if (cell.devBypassToken) {
              continue;
            }
            // Modules use lazy per-module sign-in on first open to avoid chaining OAuth popups.
            if ((cell.plane ?? 'converge').trim().toLowerCase() === 'module') {
              continue;
            }
            const existing = alreadyPairedByUrl.get(cell.apiBaseUrl);
            if (!existing) {
              newCellsToSignIn.push(cell);
              continue;
            }
            if (existingCellRequiresReauth(cell, existing)) {
              existingCellsToSignIn.push(cell);
              continue;
            }
            let hasUsableCreds = false;
            try {
              const token = await authAdapter.getValidAccessToken(existing);
              hasUsableCreds = Boolean(token);
            } catch {
              hasUsableCreds = false;
            }
            if (!hasUsableCreds) {
              existingCellsToSignIn.push(cell);
            }
          }
        } else {
          newCellsToSignIn.push(...pendingTrust.cells.filter((c) => !c.devBypassToken));
        }

        // Sign in brand-new cells before existing cells. Existing cells defer token
        // persistence until all sign-ins succeed and revision checks pass, preventing
        // credential/config mismatches or late writes after concurrent Remove.
        for (const cell of newCellsToSignIn) {
          await authAdapter.signIn(cell);
          if (!alreadyPairedUrls.has(cell.apiBaseUrl)) {
            newlySignedIn.push(cell);
          }
          if (hasSessionChanged()) {
            const cleanupError = await rollbackTemporarySignIns(newlySignedIn, alreadyPairedUrls);
            setPendingTrust(null);
            if (cleanupError) {
              setError(`Pairing was canceled because the session changed. ${cleanupError}`);
            } else if (
              pendingTrust.isBundle &&
              useSessionStore.getState().cellsRevision !== startCellsRevision
            ) {
              setError('Pairing was canceled because paired cells changed during sign-in.');
            }
            return;
          }
        }

        for (const cell of existingCellsToSignIn) {
          const tokens = await authAdapter.signIn(cell, { persist: false });
          if (hasSessionChanged()) {
            const cleanupError = await rollbackTemporarySignIns(newlySignedIn, alreadyPairedUrls);
            setPendingTrust(null);
            if (cleanupError) {
              setError(`Pairing was canceled because the session changed. ${cleanupError}`);
            } else if (
              pendingTrust.isBundle &&
              useSessionStore.getState().cellsRevision !== startCellsRevision
            ) {
              setError('Pairing was canceled because paired cells changed during sign-in.');
            }
            return;
          }
          if (tokens) {
            stagedExistingTokens.push({ cell, tokens });
          }
        }
      }
      if (hasSessionChanged()) {
        const cleanupError = await rollbackTemporarySignIns(newlySignedIn, alreadyPairedUrls);
        setPendingTrust(null);
        if (cleanupError) {
          setError(`Pairing was canceled because the session changed. ${cleanupError}`);
        } else if (
          pendingTrust.isBundle &&
          useSessionStore.getState().cellsRevision !== startCellsRevision
        ) {
          setError('Pairing was canceled because paired cells changed during sign-in.');
        }
        return;
      }

      if (stagedExistingTokens.length > 0 && authAdapter.saveTokens) {
        for (const entry of stagedExistingTokens) {
          await authAdapter.saveTokens(entry.cell, entry.tokens);
        }
      }

      if (pendingTrust.isBundle) {
        const convergeCell = pendingTrust.cells.find(
          (c) => (c.plane ?? 'converge').trim().toLowerCase() === 'converge',
        );
        const firstCoreCell = pendingTrust.cells.find(
          (c) => (c.plane ?? 'converge').trim().toLowerCase() !== 'module',
        );
        const hasConvergeCell = useSessionStore.getState().getActiveCellForPlane('converge') !== null;
        const activateCellUrl = convergeCell
          ? convergeCell.apiBaseUrl
          : !hasConvergeCell
            ? (firstCoreCell ?? pendingTrust.cells[0]).apiBaseUrl
            : null;
        addOrUpdateCells(pendingTrust.cells, qc, activateCellUrl);
        for (const mod of pendingTrust.cells) {
          if ((mod.plane ?? 'converge').trim().toLowerCase() === 'module') {
            useSessionStore
              .getState()
              .setModuleAuthStatus(mod.logicalKey || logicalKeyFor(mod), 'needs_sign_in');
          }
        }
        setPendingTrust(null);
        router.replace((convergeCell ? '/(tabs)/inbox' : '/p/diverge/hub') as never);
        return;
      }

      const cell = pendingTrust.cells[0];
      const isDiverge = (cell.plane ?? 'converge').trim().toLowerCase() === 'diverge';
      const hasConvergeCell = useSessionStore.getState().getActiveCellForPlane('converge') !== null;
      const shouldActivate = !isDiverge || !hasConvergeCell;
      addOrUpdateCell(cell, qc, shouldActivate);
      setPendingTrust(null);
      router.replace((isDiverge ? '/p/diverge/hub' : '/(tabs)/inbox') as never);
    } catch (err) {
      const cleanupError = await rollbackTemporarySignIns(newlySignedIn, alreadyPairedUrls);
      const primaryMsg = err instanceof Error ? err.message : String(err);
      setError(cleanupError ? `${primaryMsg} (${cleanupError})` : primaryMsg);
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  };

  const discoverDisabled = mdmLocked || busy || !input.trim();
  const scanDisabled = mdmLocked || busy;

  return (
    <ScrollView style={{ backgroundColor: theme.bg }} contentContainerStyle={styles.container}>
      <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>
        Connect a Converge Cell
      </Text>
      {mdmLocked ? (
        <View
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={[styles.errBox, { backgroundColor: theme.warnBg, borderColor: theme.warn }]}
        >
          <Text style={{ color: theme.warnText, fontSize: 13, fontWeight: '600' }}>
            Managed by Organization MDM — manual pairing and cell removal are disabled.
          </Text>
        </View>
      ) : null}
      <Text style={[styles.hint, { color: theme.textMuted }]}>
        {mdmLocked
          ? 'Cells and modules on this device are provisioned automatically by your IT administrator.'
          : 'Paste the zero-secret pairing JSON or cell API URL from Studio. Authentication uses OIDC PKCE with Universal Links / App Links.'}
      </Text>

      {Platform.OS !== 'web' ? (
        scanning && !mdmLocked ? (
          <QrScannerPanel
            onCancel={() => setScanning(false)}
            onScanned={(data) => {
              setScanning(false);
              setInput(data);
              void handleDiscover(data);
            }}
          />
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Scan QR code to pair cell"
            accessibilityState={{ disabled: scanDisabled }}
            accessibilityHint={mdmLocked ? 'Managed by your organization' : undefined}
            disabled={scanDisabled}
            onPress={() => {
              if (!scanDisabled) {
                setScanning(true);
              }
            }}
            style={[
              styles.secondaryBtn,
              {
                borderColor: scanDisabled ? theme.border : theme.primary,
                backgroundColor: scanDisabled ? theme.surfaceAlt : 'transparent',
                alignSelf: 'flex-start',
              },
            ]}
          >
            <Text style={{ color: scanDisabled ? theme.textMuted : theme.primary, fontWeight: '700', fontSize: 13 }}>
              Scan QR Code
            </Text>
          </Pressable>
        )
      ) : null}

      <TextInput
        {...ZERO_PHI_TEXT_INPUT_PROPS}
        editable={!mdmLocked}
        value={input}
        onChangeText={setInput}
        placeholder='{"apiUrl":"https://api.example.com","region":"us"}'
        placeholderTextColor={theme.textMuted}
        autoCapitalize="none"
        multiline
        accessibilityLabel="Pairing JSON or API URL"
        accessibilityState={{ disabled: mdmLocked }}
        accessibilityHint={mdmLocked ? 'Managed by your organization' : undefined}
        style={[
          styles.input,
          {
            backgroundColor: mdmLocked ? theme.surfaceAlt : theme.surface,
            borderColor: theme.border,
            color: mdmLocked ? theme.textMuted : theme.text,
          },
        ]}
      />

      {__DEV__ ? (
        <TextInput
          {...ZERO_PHI_TEXT_INPUT_PROPS}
          editable={!mdmLocked}
          value={devToken}
          onChangeText={setDevToken}
          placeholder="Optional __DEV__ loopback bearer token (ignored in release builds)"
          placeholderTextColor={theme.textMuted}
          autoCapitalize="none"
          secureTextEntry
          accessibilityLabel="Dev loopback bearer token"
          accessibilityState={{ disabled: mdmLocked }}
          accessibilityHint={mdmLocked ? 'Managed by your organization' : undefined}
          style={[
            styles.inputSingle,
            {
              backgroundColor: mdmLocked ? theme.surfaceAlt : theme.surface,
              borderColor: theme.border,
              color: mdmLocked ? theme.textMuted : theme.text,
            },
          ]}
        />
      ) : null}

      {error ? (
        <View
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={[styles.errBox, { backgroundColor: theme.dangerBg, borderColor: theme.danger }]}
        >
          <Text style={{ color: theme.dangerText, fontSize: 13 }}>{error}</Text>
        </View>
      ) : null}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Discover and connect cell"
        accessibilityState={{ disabled: discoverDisabled }}
        accessibilityHint={mdmLocked ? 'Managed by your organization' : undefined}
        disabled={discoverDisabled}
        onPress={() => void handleDiscover(input)}
        style={[
          styles.primaryBtn,
          discoverDisabled
            ? { backgroundColor: theme.surfaceAlt, borderColor: theme.border, borderWidth: 1 }
            : { backgroundColor: theme.primary },
        ]}
      >
        <Text
          style={[
            styles.primaryBtnText,
            { color: discoverDisabled ? theme.textMuted : theme.primaryText },
          ]}
        >
          {busy && !pendingTrust ? 'Discovering...' : 'Discover & Connect'}
        </Text>
      </Pressable>

      {!mdmLocked ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={demoMode ? 'Return to Offline Demo' : 'Try Offline Demo'}
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={() => {
            if (!demoMode) {
              try {
                enterDemoMode(qc);
              } catch (err) {
                setError(err instanceof Error ? err.message : String(err));
                return;
              }
            }
            router.replace('/p/ext/demo-spend/overview' as never);
          }}
          style={[
            styles.secondaryBtn,
            { borderColor: theme.border, paddingVertical: 10, alignItems: 'center' },
          ]}
        >
          <Text style={{ color: theme.text, fontSize: 13, fontWeight: '700' }}>
            {demoMode ? 'Return to Offline Demo' : 'Try Offline Demo'}
          </Text>
        </Pressable>
      ) : null}
      {!mdmLocked && !demoMode && pairedCells.length > 0 ? (
        <Text style={{ color: theme.textMuted, fontSize: 12, textAlign: 'center' }}>
          Your paired cells are preserved when you exit Demo Mode.
        </Text>
      ) : null}

      {pendingTrust ? (
        <View
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={[
            styles.confirmCard,
            { backgroundColor: theme.surface, borderColor: theme.warn },
          ]}
        >
          <Text style={[styles.sectionTitle, { color: theme.text, marginTop: 0 }]}>
            {pendingTrust.isBundle ? 'Confirm Bundle Trust' : 'Confirm Cell Trust'}
          </Text>
          {pendingTrust.orgLabel ? (
            <Text style={[styles.cellName, { color: theme.text }]}>
              Organization: {pendingTrust.orgLabel}
            </Text>
          ) : null}
          <Text style={[styles.hint, { color: theme.warnText }]}>
            {pendingTrust.isBundle
              ? `Verify all ${pendingTrust.cells.length} endpoints and identity provider issuers before signing in.`
              : 'Verify the API endpoint and identity provider issuer before signing in.'}
          </Text>
          <View style={styles.confirmList}>
            {pendingTrust.cells.map((cell) => {
              const planeLabel = (cell.plane ?? 'converge').trim().toUpperCase();
              const badge = regionBadgeColors(cell.cellRegion, theme.isDark);
              return (
                <View
                  key={cell.apiBaseUrl}
                  style={[
                    styles.confirmItem,
                    pendingTrust.isBundle
                      ? { backgroundColor: theme.surfaceAlt, borderColor: theme.border, borderWidth: 1, borderRadius: 10, padding: 10 }
                      : null,
                  ]}
                >
                  <View style={styles.confirmItemHeader}>
                    <Text style={[styles.cellName, { color: theme.text }]}>{cell.displayName}</Text>
                    <View style={[styles.badge, { backgroundColor: badge.bg }]}>
                      <Text style={[styles.badgeText, { color: badge.fg }]}>
                        {planeLabel}
                      </Text>
                    </View>
                  </View>
                  <Text style={[styles.cellUrl, { color: theme.textMuted }]}>
                    Plane: {planeLabel}
                  </Text>
                  <Text style={[styles.cellUrl, { color: theme.textMuted }]}>
                    Region: {cell.cellRegion.toUpperCase()}
                  </Text>
                  <Text style={[styles.cellUrl, { color: theme.text }]}>
                    API Endpoint: {cell.apiBaseUrl}
                  </Text>
                  <Text style={[styles.cellUrl, { color: theme.text }]}>
                    OIDC Issuer: {cell.issuer}
                  </Text>
                  <Text style={[styles.cellUrl, { color: theme.textMuted }]}>
                    Client ID: {cell.mobileClientId}
                  </Text>
                  <Text style={[styles.cellUrl, { color: theme.textMuted }]}>
                    Redirect URI: {cell.redirectUri}
                  </Text>
                </View>
              );
            })}
          </View>
          <View style={styles.cellActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Trust & Sign In"
              disabled={busy}
              onPress={() => void handleConfirmTrust()}
              style={[
                styles.primaryBtn,
                { flex: 1, backgroundColor: busy ? theme.border : theme.primary },
              ]}
            >
              <Text style={[styles.primaryBtnText, { color: theme.primaryText }]}>
                {busy ? 'Signing In...' : 'Trust & Sign In'}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel cell pairing"
              disabled={busy}
              onPress={() => setPendingTrust(null)}
              style={[styles.secondaryBtn, { borderColor: theme.border, paddingVertical: 12 }]}
            >
              <Text style={{ color: theme.text, fontWeight: '600' }}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>
        Paired Cells
      </Text>
      {demoMode ? (
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          Offline Demo Mode is active. Exit Demo Mode to manage or switch your paired cells.
        </Text>
      ) : pairedCells.length === 0 ? (
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          {Platform.OS === 'web'
            ? 'Using same-origin web session cookie by default.'
            : 'No cells paired yet.'}
        </Text>
      ) : (
        pairedCells.map((cell) => {
          const isActive = cell.apiBaseUrl === activeCellUrl;
          const normOrg = (cell.orgId ?? '').trim().toLowerCase();
          const isManaged = Boolean(
            normOrg && Object.prototype.hasOwnProperty.call(managedOrgIds, normOrg),
          );
          const removeDisabled = busy || mdmLocked || isManaged;
          const badge = regionBadgeColors(cell.cellRegion, theme.isDark);
          return (
            <View
              key={cell.apiBaseUrl}
              style={[
                styles.cellCard,
                {
                  backgroundColor: theme.surface,
                  borderColor: isActive ? theme.primary : theme.border,
                },
              ]}
            >
              <View style={styles.cellInfo}>
                <View style={[styles.badge, { backgroundColor: badge.bg }]}>
                  <Text style={[styles.badgeText, { color: badge.fg }]}>
                    {cell.cellRegion.toUpperCase()}
                  </Text>
                </View>
                <Text style={[styles.cellName, { color: theme.text }]}>{cell.displayName}</Text>
                <Text style={[styles.cellUrl, { color: theme.textMuted }]}>{cell.apiBaseUrl}</Text>
              </View>
              <View style={styles.cellActions}>
                {!isActive ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Switch to ${cell.displayName}`}
                    accessibilityState={{ disabled: busy }}
                    disabled={busy}
                    onPress={() => {
                      const isDiverge = (cell.plane ?? 'converge').trim().toLowerCase() === 'diverge';
                      switchCell(cell.apiBaseUrl, qc);
                      router.replace((isDiverge ? '/p/diverge/hub' : '/(tabs)/inbox') as never);
                    }}
                    style={[styles.secondaryBtn, { borderColor: busy ? theme.border : theme.primary, opacity: busy ? 0.5 : 1 }]}
                  >
                    <Text style={{ color: theme.primary, fontWeight: '600' }}>Switch</Text>
                  </Pressable>
                ) : (
                  <Text style={{ color: theme.ok, fontWeight: '700', fontSize: 12 }}>Active</Text>
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    isManaged
                      ? `${cell.displayName} managed by organization`
                      : `Remove ${cell.displayName}`
                  }
                  accessibilityState={{ disabled: removeDisabled }}
                  accessibilityHint={
                    mdmLocked || isManaged ? 'Managed by your organization' : undefined
                  }
                  disabled={removeDisabled}
                  onPress={async () => {
                    const latest = useSessionStore.getState();
                    if (
                      latest.orgPolicy.lockOrgConfig === true ||
                      (normOrg && Object.prototype.hasOwnProperty.call(latest.managedOrgIds, normOrg))
                    ) {
                      setError('Managed cells cannot be removed manually.');
                      return;
                    }
                    try {
                      await Promise.allSettled(
                        registry.getPlugins().map((plugin) => plugin.onCellUnpair?.(cell)),
                      );
                      await removeCell(cell.apiBaseUrl, qc);
                    } catch (err) {
                      setError(err instanceof Error ? err.message : String(err));
                    }
                  }}
                  style={[
                    styles.secondaryBtn,
                    removeDisabled
                      ? { borderColor: theme.border, backgroundColor: theme.surfaceAlt }
                      : { borderColor: theme.danger },
                  ]}
                >
                  <Text style={{ color: removeDisabled ? theme.textMuted : theme.danger, fontWeight: '600' }}>
                    {isManaged ? 'Managed' : 'Remove'}
                  </Text>
                </Pressable>
              </View>
            </View>
          );
        })
      )}
    </ScrollView>
  );
}

export default PairScreen;

const styles = StyleSheet.create({
  container: {
    padding: 20,
    gap: 14,
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
  },
  heading: {
    fontSize: 22,
    fontWeight: '700',
  },
  hint: {
    fontSize: 14,
    lineHeight: 20,
  },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    minHeight: 92,
    fontSize: 14,
    textAlignVertical: 'top',
  },
  inputSingle: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    fontSize: 14,
  },
  errBox: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
  },
  primaryBtn: {
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  primaryBtnText: {
    fontSize: 15,
    fontWeight: '700',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    marginTop: 8,
  },
  cellCard: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  cellInfo: {
    flex: 1,
    minWidth: 180,
    gap: 4,
  },
  badge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  cellName: {
    fontSize: 15,
    fontWeight: '700',
  },
  cellUrl: {
    fontSize: 12,
  },
  cellActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  secondaryBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  confirmCard: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 10,
  },
  confirmList: {
    gap: 10,
  },
  confirmItem: {
    gap: 4,
  },
  confirmItemHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
});
