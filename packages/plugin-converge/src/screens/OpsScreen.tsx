import React, { useEffect, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  openAuthUrl,
  PluginSlots,
  SlideToConfirm,
  useTheme,
  ZERO_PHI_TEXT_INPUT_PROPS,
} from '@divergedev/remote-core';
import {
  formatTimestamp,
  useCallerIdentity,
  useConnectedOAuth,
  useControlFlags,
  useExplainAuthz,
  useFactorySummary,
  useResetCanaryCircuit,
  useRevokeConnectedOAuth,
  useSetControlFlags,
  useStartOAuthConnect,
  useVerifyAuditChain,
} from '../api/queries';
import { ComplianceProofCard } from '../components/ComplianceProofCard';
import { FailureMemoryCard } from '../components/FailureMemoryCard';
import { WorkOrderForm } from '../components/WorkOrderForm';

function oauthStatusMeta(raw: string): { status: string; label: string; tone: 'ok' | 'warn' | 'err' } {
  switch (raw) {
    case 'connected':
      return { status: 'connected', label: 'Connected', tone: 'ok' };
    case 'refreshable':
      return { status: 'refreshable', label: 'Connected (auto-refresh)', tone: 'ok' };
    case 'expiring_soon':
      return { status: 'expiring_soon', label: 'Expiring soon', tone: 'warn' };
    case 'needs_reconnect':
      return { status: 'needs_reconnect', label: 'Needs reconnect', tone: 'err' };
    default:
      return { status: 'not_connected', label: 'Not connected', tone: 'warn' };
  }
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export default function OpsScreen() {
  const theme = useTheme();
  const { data: identity } = useCallerIdentity();
  const { data: flags } = useControlFlags();
  const { data: summary } = useFactorySummary();
  const {
    data: oauthData,
    isLoading: oauthLoading,
    isError: oauthError,
    error: oauthErr,
    refetch: refetchOAuth,
  } = useConnectedOAuth();

  const setFlags = useSetControlFlags();
  const resetCanary = useResetCanaryCircuit();
  const verifyAudit = useVerifyAuditChain();
  const explainAuthz = useExplainAuthz();
  const startOAuthConnect = useStartOAuthConnect();
  const revokeOAuth = useRevokeConnectedOAuth();

  const [oauthStatusMessage, setOauthStatusMessage] = useState('');
  const [oauthErrorMessage, setOauthErrorMessage] = useState('');

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const connected = params.get('oauth_connected');
    const oauthErrParam = params.get('oauth_error');
    if (connected) {
      setOauthStatusMessage(`Connected delegated OAuth account for ${connected}.`);
      setOauthErrorMessage('');
    } else if (oauthErrParam) {
      setOauthErrorMessage(`Delegated OAuth connection failed: ${oauthErrParam}.`);
      setOauthStatusMessage('');
    }
    if (connected || oauthErrParam) {
      params.delete('oauth_connected');
      params.delete('oauth_error');
      const nextSearch = params.toString();
      const nextURL = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState(null, '', nextURL);
    }
  }, []);

  const [auditDate, setAuditDate] = useState(new Date().toISOString().slice(0, 10));
  const [auditMax, setAuditMax] = useState('100');
  const [auditResult, setAuditResult] = useState<string | null>(null);

  const [expAction, setExpAction] = useState('flags:write');
  const [expResource, setExpResource] = useState('');
  const [expTeam, setExpTeam] = useState('');
  const [expTenant, setExpTenant] = useState('');
  const [expRegion, setExpRegion] = useState('');
  const [expRepo, setExpRepo] = useState('');
  const [expResult, setExpResult] = useState<string | null>(null);

  const capabilities = identity?.capabilities;
  const canWriteFlags = Boolean(capabilities?.canWriteFlags);
  const canResetCanary = Boolean(capabilities?.canResetCanary);
  const canVerifyAudit = Boolean(capabilities?.canVerifyAudit);

  const flagsHint = capabilities?.elevationHints?.['flags:write'] ?? '';
  const canaryHint = capabilities?.elevationHints?.['canary:reset'] ?? '';
  const auditHint = capabilities?.elevationHints?.['audit:verify'] ?? '';

  const canConnectOAuth = Boolean(capabilities?.interactiveWebSession || capabilities?.interactiveMobileSession);
  const oauthAccounts = oauthData?.accounts ?? [];
  const availableOAuthConnectors = oauthData?.availableConnectors ?? [];

  const handleConnectOAuth = async (connector: string) => {
    setOauthErrorMessage('');
    setOauthStatusMessage('');
    try {
      const res = await startOAuthConnect.mutateAsync({ connector, returnPath: '/ui/ops' });
      if (!res.authorizationUrl || !isSafeHttpUrl(res.authorizationUrl)) {
        setOauthErrorMessage('Received unsafe OAuth authorization URL from server.');
        return;
      }
      await openAuthUrl(res.authorizationUrl);
      if (Platform.OS !== 'web') {
        void refetchOAuth();
      }
    } catch (err) {
      setOauthErrorMessage(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>
        Operations & Audit
      </Text>

      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[styles.sectionTitle, { color: theme.text }]}>Emergency Kill Switches</Text>
        <Text style={{ color: theme.textMuted, fontSize: 13 }}>
          Factory: {flags?.paused ? 'PAUSED' : 'ACTIVE'} · Auto-Merge:{' '}
          {flags?.autoMergePaused ? 'PAUSED' : 'ACTIVE'} · Canary Breaker:{' '}
          {summary?.canaryCircuitOpen ? 'OPEN' : 'CLOSED'}
        </Text>

        <SlideToConfirm
          label={flags?.paused ? 'Resume Factory' : 'Pause Factory'}
          confirmLabel={flags?.paused ? 'Resume' : 'Pause'}
          requireReason
          disabled={!canWriteFlags}
          danger={!flags?.paused}
          busy={setFlags.isPending}
          onConfirm={async (reason) => {
            await setFlags.mutateAsync({
              paused: !flags?.paused,
              autoMergePaused: Boolean(flags?.autoMergePaused),
              reason,
            });
          }}
        />
        {!canWriteFlags && flagsHint ? <Text style={[styles.meta, { color: theme.textMuted }]}>{flagsHint}</Text> : null}

        <SlideToConfirm
          label={flags?.autoMergePaused ? 'Resume Auto-Merge' : 'Pause Auto-Merge'}
          confirmLabel={flags?.autoMergePaused ? 'Resume' : 'Pause'}
          requireReason
          disabled={!canWriteFlags}
          danger={!flags?.autoMergePaused}
          busy={setFlags.isPending}
          onConfirm={async (reason) => {
            await setFlags.mutateAsync({
              paused: Boolean(flags?.paused),
              autoMergePaused: !flags?.autoMergePaused,
              reason,
            });
          }}
        />

        <SlideToConfirm
          label="Reset Canary Circuit"
          confirmLabel="Reset"
          requireReason
          disabled={!canResetCanary}
          danger
          busy={resetCanary.isPending}
          onConfirm={async (reason) => {
            await resetCanary.mutateAsync(reason);
          }}
        />
        {!canResetCanary && canaryHint ? <Text style={[styles.meta, { color: theme.textMuted }]}>{canaryHint}</Text> : null}
      </View>

      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[styles.sectionTitle, { color: theme.text }]}>Verify WORM Audit Chain</Text>
        <View style={styles.fieldRow}>
          <TextInput
            {...ZERO_PHI_TEXT_INPUT_PROPS}
            value={auditDate}
            onChangeText={setAuditDate}
            placeholder="YYYY-MM-DD"
            placeholderTextColor={theme.textMuted}
            accessibilityLabel="Audit date"
            style={[styles.inputInline, { borderColor: theme.border, color: theme.text }]}
          />
          <TextInput
            {...ZERO_PHI_TEXT_INPUT_PROPS}
            value={auditMax}
            onChangeText={setAuditMax}
            keyboardType="numeric"
            placeholder="Max records"
            placeholderTextColor={theme.textMuted}
            accessibilityLabel="Audit max records"
            style={[styles.inputSmall, { borderColor: theme.border, color: theme.text }]}
          />
        </View>
        <Pressable
          accessibilityRole="button"
          disabled={!canVerifyAudit || verifyAudit.isPending}
          onPress={async () => {
            const parsedMax = Number.parseInt(auditMax, 10);
            const res = await verifyAudit.mutateAsync({
              date: auditDate.trim(),
              maxRecords: Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : 100,
            });
            setAuditResult(
              `${res.valid ? 'VALID' : 'INVALID'} · checked=${res.recordsChecked}${res.firstError ? ` · error=${res.firstError}` : ''}`,
            );
          }}
          style={[
            styles.btn,
            { backgroundColor: !canVerifyAudit ? theme.border : theme.primary },
          ]}
        >
          <Text style={{ color: theme.primaryText, fontWeight: '700' }}>
            {verifyAudit.isPending ? 'Verifying...' : 'Verify Audit Chain'}
          </Text>
        </Pressable>
        {!canVerifyAudit && auditHint ? <Text style={[styles.meta, { color: theme.textMuted }]}>{auditHint}</Text> : null}
        {auditResult ? <Text style={{ color: theme.text, fontSize: 13 }}>{auditResult}</Text> : null}
      </View>

      <FailureMemoryCard />
      <ComplianceProofCard />

      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[styles.sectionTitle, { color: theme.text }]}>Explain Authorization</Text>
        <TextInput
          {...ZERO_PHI_TEXT_INPUT_PROPS}
          value={expAction}
          onChangeText={setExpAction}
          placeholder="Action (e.g., flags:write)"
          placeholderTextColor={theme.textMuted}
          autoCapitalize="none"
          accessibilityLabel="Action to explain"
          style={[styles.input, { borderColor: theme.border, color: theme.text }]}
        />
        <View style={styles.fieldRow}>
          <TextInput
            {...ZERO_PHI_TEXT_INPUT_PROPS}
            value={expResource}
            onChangeText={setExpResource}
            placeholder="Resource ID (optional)"
            placeholderTextColor={theme.textMuted}
            autoCapitalize="none"
            accessibilityLabel="Explain resource ID"
            style={[styles.inputInline, { borderColor: theme.border, color: theme.text }]}
          />
          <TextInput
            {...ZERO_PHI_TEXT_INPUT_PROPS}
            value={expTeam}
            onChangeText={setExpTeam}
            placeholder="Team (optional)"
            placeholderTextColor={theme.textMuted}
            autoCapitalize="none"
            accessibilityLabel="Explain team"
            style={[styles.inputInline, { borderColor: theme.border, color: theme.text }]}
          />
        </View>
        <View style={styles.fieldRow}>
          <TextInput
            {...ZERO_PHI_TEXT_INPUT_PROPS}
            value={expTenant}
            onChangeText={setExpTenant}
            placeholder="Tenant ID (optional)"
            placeholderTextColor={theme.textMuted}
            autoCapitalize="none"
            accessibilityLabel="Explain tenant ID"
            style={[styles.inputInline, { borderColor: theme.border, color: theme.text }]}
          />
          <TextInput
            {...ZERO_PHI_TEXT_INPUT_PROPS}
            value={expRegion}
            onChangeText={setExpRegion}
            placeholder="Data Region (optional)"
            placeholderTextColor={theme.textMuted}
            autoCapitalize="none"
            accessibilityLabel="Explain data region"
            style={[styles.inputInline, { borderColor: theme.border, color: theme.text }]}
          />
        </View>
        <TextInput
          {...ZERO_PHI_TEXT_INPUT_PROPS}
          value={expRepo}
          onChangeText={setExpRepo}
          placeholder="Repository Path (optional)"
          placeholderTextColor={theme.textMuted}
          autoCapitalize="none"
          accessibilityLabel="Explain repository path"
          style={[styles.input, { borderColor: theme.border, color: theme.text }]}
        />
        <Pressable
          accessibilityRole="button"
          disabled={!expAction.trim() || explainAuthz.isPending}
          onPress={async () => {
            const res = await explainAuthz.mutateAsync({
              action: expAction.trim(),
              resourceId: expResource.trim(),
              team: expTeam.trim(),
              tenantId: expTenant.trim(),
              dataRegion: expRegion.trim(),
              repoPath: expRepo.trim(),
            });
            setExpResult(`${res.allowed ? 'ALLOWED' : 'DENIED'} (${res.code}) — ${res.reason}`);
          }}
          style={[styles.btn, { backgroundColor: theme.primary }]}
        >
          <Text style={{ color: theme.primaryText, fontWeight: '700' }}>Explain Policy</Text>
        </Pressable>
        {expResult ? <Text style={{ color: theme.text, fontSize: 13 }}>{expResult}</Text> : null}
      </View>

      <WorkOrderForm />

      <PluginSlots slot="ops.sections" />

      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <View style={styles.headerRow}>
          <Text style={[styles.sectionTitle, { color: theme.text }]}>
            Connected OAuth Accounts{oauthData?.dataRegion ? ` (${oauthData.dataRegion})` : ''}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => void refetchOAuth()}
            style={[styles.secondaryBtn, { borderColor: theme.border }]}
          >
            <Text style={{ color: theme.text, fontWeight: '600', fontSize: 12 }}>Refresh OAuth</Text>
          </Pressable>
        </View>
        {oauthStatusMessage ? (
          <View
            accessibilityRole="alert"
            style={[styles.oauthCard, { borderColor: theme.ok, backgroundColor: theme.okBg }]}
          >
            <Text style={{ color: theme.okText, fontSize: 13 }}>{oauthStatusMessage}</Text>
          </View>
        ) : null}
        {oauthErrorMessage ? (
          <View
            accessibilityRole="alert"
            style={[styles.oauthCard, { borderColor: theme.danger, backgroundColor: theme.dangerBg }]}
          >
            <Text style={{ color: theme.dangerText, fontSize: 13 }}>{oauthErrorMessage}</Text>
          </View>
        ) : null}
        {oauthLoading ? (
          <Text style={{ color: theme.textMuted, fontSize: 13 }}>Loading connected OAuth accounts...</Text>
        ) : oauthError ? (
          <View
            accessibilityRole="alert"
            style={[
              styles.oauthCard,
              { borderColor: theme.danger, backgroundColor: theme.dangerBg },
            ]}
          >
            <Text style={{ color: theme.dangerText, fontSize: 13 }}>
              Failed to load connected OAuth accounts:{' '}
              {oauthErr instanceof Error ? oauthErr.message : String(oauthErr)}
            </Text>
          </View>
        ) : (
          <>
            {availableOAuthConnectors.length > 0 ? (
              <View style={{ gap: 8 }}>
                <Text style={{ color: theme.text, fontWeight: '700', fontSize: 13 }}>
                  Available OAuth Connectors
                </Text>
                {availableOAuthConnectors.map((item) => {
                  const health = oauthStatusMeta(item.status || (item.connected ? 'connected' : 'not_connected'));
                  const needsPrimary = health.status === 'not_connected' || health.status === 'needs_reconnect';
                  const actionVerb = health.status === 'not_connected' ? 'Connect' : 'Reconnect';
                  const pillColors =
                    health.tone === 'ok'
                      ? { bg: theme.okBg, fg: theme.okText }
                      : health.tone === 'err'
                        ? { bg: theme.dangerBg, fg: theme.dangerText }
                        : { bg: theme.warnBg, fg: theme.warnText };
                  const disabled = !canConnectOAuth || startOAuthConnect.isPending;
                  return (
                    <View
                      key={item.connector}
                      style={[styles.oauthCard, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}
                    >
                      <View style={styles.headerRow}>
                        <Text style={{ color: theme.text, fontWeight: '700', fontSize: 13 }}>
                          {item.displayName || item.connector}
                        </Text>
                        <View style={[styles.statusPill, { backgroundColor: pillColors.bg }]}>
                          <Text style={{ color: pillColors.fg, fontSize: 11, fontWeight: '700' }}>
                            {health.label}
                          </Text>
                        </View>
                      </View>
                      <Text style={[styles.meta, { color: theme.textMuted }]}>
                        {item.connector}
                        {item.kind ? ` · ${item.kind}` : ''}
                        {item.scopes.length ? ` · Scopes: ${item.scopes.join(', ')}` : ''}
                      </Text>
                      <Pressable
                        accessibilityRole="button"
                        disabled={disabled}
                        onPress={() => void handleConnectOAuth(item.connector)}
                        style={
                          needsPrimary
                            ? [styles.btn, { backgroundColor: disabled ? theme.border : theme.primary }]
                            : [styles.secondaryBtn, { borderColor: theme.border, opacity: disabled ? 0.6 : 1 }]
                        }
                      >
                        <Text
                          style={{
                            color: needsPrimary ? theme.primaryText : theme.text,
                            fontWeight: '700',
                            fontSize: 12,
                          }}
                        >
                          {actionVerb} {item.displayName || item.connector}
                        </Text>
                      </Pressable>
                    </View>
                  );
                })}
              </View>
            ) : null}

            {oauthAccounts.length === 0 ? (
              <Text style={{ color: theme.textMuted, fontSize: 13 }}>
                No delegated OAuth connectors active in this cell.
              </Text>
            ) : (
              oauthAccounts.map((acct) => {
                const health = oauthStatusMeta(acct.status || 'connected');
                const pillColors =
                  health.tone === 'ok'
                    ? { bg: theme.okBg, fg: theme.okText }
                    : health.tone === 'err'
                      ? { bg: theme.dangerBg, fg: theme.dangerText }
                      : { bg: theme.warnBg, fg: theme.warnText };
                return (
                  <View
                    key={`${acct.connector}-${acct.dataRegion}`}
                    style={[styles.oauthCard, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}
                  >
                    <View style={styles.headerRow}>
                      <Text style={{ color: theme.text, fontWeight: '700', fontSize: 13 }}>
                        {acct.connector} ({acct.dataRegion || oauthData?.dataRegion || 'default'})
                      </Text>
                      <View style={[styles.statusPill, { backgroundColor: pillColors.bg }]}>
                        <Text style={{ color: pillColors.fg, fontSize: 11, fontWeight: '700' }}>
                          {health.label}
                        </Text>
                      </View>
                    </View>
                    <Text style={[styles.meta, { color: theme.textMuted }]}>
                      {acct.hasRefreshToken ? 'Auto-refresh' : 'Manual'} · Scopes: {acct.scopes.join(', ') || '—'} ·
                      Updated: {formatTimestamp(acct.updatedAt)} · Expires:{' '}
                      {acct.expiresAt ? formatTimestamp(acct.expiresAt) : 'None'}
                    </Text>
                    <SlideToConfirm
                      label={`Revoke ${acct.connector}`}
                      confirmLabel="Revoke"
                      danger
                      busy={revokeOAuth.isPending}
                      onConfirm={async () => {
                        await revokeOAuth.mutateAsync(acct.connector);
                        setOauthStatusMessage(`Revoked delegated OAuth connection for ${acct.connector}.`);
                        setOauthErrorMessage('');
                      }}
                    />
                  </View>
                );
              })
            )}
          </>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 16,
    gap: 14,
    maxWidth: 920,
    width: '100%',
    alignSelf: 'center',
  },
  headerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  fieldRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  heading: {
    fontSize: 22,
    fontWeight: '700',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  meta: {
    fontSize: 12,
  },
  card: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 10,
  },
  oauthCard: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    gap: 6,
  },
  statusPill: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
  },
  inputInline: {
    flex: 1,
    minWidth: 160,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
  },
  inputSmall: {
    width: 110,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
  },
  btn: {
    alignSelf: 'flex-start',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
  },
  secondaryBtn: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
});
