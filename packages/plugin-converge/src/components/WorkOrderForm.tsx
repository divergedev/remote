import React, { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTheme, ZERO_PHI_TEXT_INPUT_PROPS } from '@divergedev/remote-core';
import {
  generateWorkOrderRunId,
  useCallerIdentity,
  useCatalogRepos,
  useSubmitWorkOrder,
  useWorkOrderOptions,
} from '../api/queries';
import { AutonomyTier, Priority } from '../gen/converge/v1/converge_pb';

const TIERS = [
  { value: AutonomyTier.AUTONOMY_TIER_0_AUTOMATED, label: 'Tier 0' },
  { value: AutonomyTier.AUTONOMY_TIER_1_SCOPED, label: 'Tier 1' },
  { value: AutonomyTier.AUTONOMY_TIER_2_MULTI_REPO, label: 'Tier 2' },
  { value: AutonomyTier.AUTONOMY_TIER_3_HIGH_ASSURANCE, label: 'Tier 3' },
] as const;

const PRIORITIES = [
  { value: Priority.P0_SECURITY, label: 'P0 Security' },
  { value: Priority.P1_FLEET, label: 'P1 Fleet' },
  { value: Priority.P2_PRODUCT, label: 'P2 Product' },
] as const;

const MAX_REPO_SUGGESTIONS = 5;

export function formatUsd(cents: number): string {
  if (!Number.isFinite(cents)) return '0';
  return (cents / 100).toFixed(cents % 100 === 0 ? 0 : 2);
}

/** Parses a positive dollar amount into cents, or returns null. */
export function parseUsdToCents(raw: string): number | null {
  const value = raw.trim().replace(/^\$\s*/, '');
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(value)) return null;
  const cents = Math.round(Number(value) * 100);
  return cents > 0 ? cents : null;
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  const theme = useTheme();
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: theme.text }]}>{label}</Text>
      {children}
      {hint ? <Text style={[styles.meta, { color: theme.textMuted }]}>{hint}</Text> : null}
    </View>
  );
}

function ChoiceRow<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  const theme = useTheme();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.row}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityLabel={option.label}
            accessibilityState={{ checked: active }}
            aria-checked={active}
            onPress={() => onChange(option.value)}
            style={[
              styles.chip,
              {
                borderColor: active ? theme.primary : theme.border,
                backgroundColor: active ? theme.primary : theme.surfaceAlt,
              },
            ]}
          >
            <Text style={{ color: active ? theme.primaryText : theme.text, fontSize: 13, fontWeight: '600' }}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function Checkbox({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      aria-checked={checked}
      onPress={() => onChange(!checked)}
      style={styles.checkboxRow}
    >
      <View
        style={[
          styles.checkboxBox,
          {
            borderColor: checked ? theme.primary : theme.border,
            backgroundColor: checked ? theme.primary : theme.surface,
          },
        ]}
      >
        {checked ? <Text style={{ color: theme.primaryText, fontSize: 11, fontWeight: '700' }}>✓</Text> : null}
      </View>
      <Text style={{ color: theme.text, fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

export function WorkOrderForm() {
  const theme = useTheme();
  const router = useRouter();
  const { data: identity } = useCallerIdentity();
  const { data: options, isLoading: optionsLoading, isError: optionsFailed } = useWorkOrderOptions();
  const submitWorkOrder = useSubmitWorkOrder();

  const [repo, setRepo] = useState('');
  const [repoPicked, setRepoPicked] = useState(false);
  const [team, setTeam] = useState('');
  const [tenant, setTenant] = useState('');
  const [region, setRegion] = useState('');
  const [tier, setTier] = useState<AutonomyTier>(AutonomyTier.AUTONOMY_TIER_1_SCOPED);
  const [priority, setPriority] = useState<Priority>(Priority.P1_FLEET);
  const [intent, setIntent] = useState('');
  const [source, setSource] = useState('');
  const [command, setCommand] = useState('');
  const [codemodOnly, setCodemodOnly] = useState(false);
  const [autoMerge, setAutoMerge] = useState(false);
  const [chosenModel, setChosenModel] = useState<string | null>(null);
  const [typedBudget, setTypedBudget] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [lastWorkflowId, setLastWorkflowId] = useState('');
  const [error, setError] = useState('');
  const autoFilledMetaRef = useRef<{ tenant: boolean; region: boolean }>({ tenant: false, region: false });
  // A retry of the same order reuses its run id, so it cannot start a second run.
  const attemptRef = useRef<{ payloadKey: string; runId: string }>({
    payloadKey: '',
    runId: generateWorkOrderRunId(),
  });

  const trimmedRepo = repo.trim();
  const { data: repos = [] } = useCatalogRepos('', { enabled: !repoPicked && Boolean(trimmedRepo) });
  const repoNeedle = trimmedRepo.toLowerCase();
  const suggestions =
    repoPicked || !repoNeedle
      ? []
      : repos
          .filter(
            (r) =>
              r.repoPath.toLowerCase().includes(repoNeedle) || r.team.toLowerCase().includes(repoNeedle),
          )
          .slice(0, MAX_REPO_SUGGESTIONS);

  const models = options?.models ?? [];
  const hasModelEffort = (target: string | null | undefined) =>
    Boolean(target && models.some((m) => m.efforts.some((e) => e.model === target)));
  const activeModelName = hasModelEffort(chosenModel)
    ? chosenModel!
    : hasModelEffort(options?.defaultModel)
      ? options!.defaultModel
      : undefined;
  const selected = models.find((m) => m.efforts.some((e) => e.model === activeModelName)) ?? models[0];
  const effort = selected?.efforts.find((e) => e.model === activeModelName) ?? selected?.efforts[0];

  const pickModel = (id: string) => {
    const next = models.find((m) => m.id === id);
    const sameEffort = next?.efforts.find((e) => e.label === effort?.label);
    setChosenModel((sameEffort ?? next?.efforts[0])?.model ?? null);
  };

  const capabilities = identity?.capabilities;
  const canSubmit = Boolean(capabilities?.canSubmitTask);
  const submitHint = capabilities?.elevationHints?.['task:submit'] ?? '';
  const maxBudget = capabilities?.maxBudgetCentsUsd ?? 0;
  const defaultBudget = options?.defaultBudgetCentsUsd ?? 0;
  const initialBudgetCents =
    defaultBudget > 0 ? (maxBudget > 0 ? Math.min(defaultBudget, maxBudget) : defaultBudget) : 0;

  const budgetText = typedBudget ?? (initialBudgetCents > 0 ? formatUsd(initialBudgetCents) : '');
  const budgetCents = parseUsdToCents(budgetText);
  let budgetError = '';
  if (!codemodOnly && budgetText.trim() && budgetCents === null) {
    budgetError = 'Enter an amount in US dollars, for example 15 or 7.50.';
  } else if (!codemodOnly && budgetCents !== null && maxBudget > 0 && budgetCents > maxBudget) {
    budgetError = `Your role allows up to $${formatUsd(maxBudget)} per task.`;
  } else if (!codemodOnly && !budgetText.trim() && maxBudget > 0 && defaultBudget > maxBudget) {
    budgetError = `Your role allows up to $${formatUsd(maxBudget)} per task.`;
  }

  const hasAgentSelection = Boolean(selected?.driver?.trim() && effort?.model?.trim());
  const ready =
    canSubmit &&
    Boolean(trimmedRepo && team.trim() && intent.trim()) &&
    !budgetError &&
    (codemodOnly || (!optionsLoading && !optionsFailed && hasAgentSelection));

  const submit = async () => {
    if (!ready || submitWorkOrder.isPending) {
      return;
    }
    setError('');
    setLastWorkflowId('');
    const payload = {
      repoPath: trimmedRepo,
      team: team.trim(),
      tenantId: tenant.trim(),
      dataRegion: region.trim(),
      tier,
      priority,
      intentSummary: intent.trim(),
      sourceRef: source.trim(),
      command: command.trim(),
      codemodOnly,
      allowAutoMerge: autoMerge,
      driver: codemodOnly ? '' : (selected?.driver ?? ''),
      model: codemodOnly ? '' : (effort?.model ?? ''),
      budgetCentsUsd: codemodOnly ? 0 : (budgetCents ?? 0),
    };
    const payloadKey = JSON.stringify(payload);
    if (attemptRef.current.payloadKey && attemptRef.current.payloadKey !== payloadKey) {
      attemptRef.current = { payloadKey, runId: generateWorkOrderRunId() };
    } else {
      attemptRef.current.payloadKey = payloadKey;
    }
    try {
      const res = await submitWorkOrder.mutateAsync({ runId: attemptRef.current.runId, ...payload });
      setLastWorkflowId(res.workflowId);
      attemptRef.current = { payloadKey: '', runId: generateWorkOrderRunId() };
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const inputStyle = [styles.input, { borderColor: theme.border, color: theme.text }];

  return (
    <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <Text style={[styles.sectionTitle, { color: theme.text }]}>Submit Work Order</Text>

      <Field label="Repository">
        <TextInput
          value={repo}
          onChangeText={(value) => {
            setRepo(value);
            setRepoPicked(false);
            if (autoFilledMetaRef.current.tenant) {
              setTenant('');
              autoFilledMetaRef.current.tenant = false;
            }
            if (autoFilledMetaRef.current.region) {
              setRegion('');
              autoFilledMetaRef.current.region = false;
            }
          }}
          placeholder="Repository path"
          placeholderTextColor={theme.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel="Work order repository path"
          style={inputStyle}
        />
        {suggestions.map((r) => (
          <Pressable
            key={r.repoPath}
            accessibilityRole="button"
            accessibilityLabel={`Use repository ${r.repoPath}`}
            onPress={() => {
              setRepo(r.repoPath);
              setRepoPicked(true);
              setTeam(r.team);
              setTenant(r.tenantId);
              setRegion(r.dataRegion);
              autoFilledMetaRef.current = { tenant: true, region: true };
            }}
            style={[styles.suggestion, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}
          >
            <Text style={{ color: theme.text, fontSize: 13 }}>{r.repoPath}</Text>
          </Pressable>
        ))}
      </Field>

      <Field label="Team">
        <TextInput
          value={team}
          onChangeText={setTeam}
          placeholder="Team"
          placeholderTextColor={theme.textMuted}
          autoCapitalize="none"
          accessibilityLabel="Work order team"
          style={inputStyle}
        />
      </Field>

      <Field label="Instructions" hint="Say what to change and how to tell that it is done.">
        <TextInput
          {...ZERO_PHI_TEXT_INPUT_PROPS}
          value={intent}
          onChangeText={setIntent}
          placeholder="Intent summary"
          placeholderTextColor={theme.textMuted}
          multiline
          accessibilityLabel="Work order intent summary"
          style={[...inputStyle, styles.textarea]}
        />
      </Field>

      {!codemodOnly && selected && effort ? (
        <>
          <Field label="Model">
            <ChoiceRow
              label="Model"
              options={models.map((m) => ({ value: m.id, label: m.label }))}
              value={selected.id}
              onChange={pickModel}
            />
          </Field>
          {selected.efforts.length > 1 ? (
            <Field label="Effort" hint="Higher effort thinks for longer and costs more.">
              <ChoiceRow
                label="Effort"
                options={selected.efforts.map((e) => ({ value: e.model, label: e.label }))}
                value={effort.model}
                onChange={setChosenModel}
              />
            </Field>
          ) : null}
        </>
      ) : null}
      {!codemodOnly && optionsLoading && !options ? (
        <Text style={[styles.meta, { color: theme.textMuted }]}>Loading available models...</Text>
      ) : null}
      {!codemodOnly && optionsFailed ? (
        <Text accessibilityRole="alert" style={{ color: theme.warnText, fontSize: 12 }}>
          The model list could not be loaded, so an agent cannot be selected.
        </Text>
      ) : null}
      {!codemodOnly && !optionsLoading && !optionsFailed && !hasAgentSelection ? (
        <Text accessibilityRole="alert" style={{ color: theme.warnText, fontSize: 12 }}>
          No models are configured on this cell, so an agent cannot be selected.
        </Text>
      ) : null}

      {!codemodOnly ? (
        <Field
          label="Budget limit (USD)"
          hint={!budgetError && maxBudget > 0 ? `Your role allows up to $${formatUsd(maxBudget)} per task.` : undefined}
        >
          <TextInput
            value={budgetText}
            onChangeText={setTypedBudget}
            placeholder={defaultBudget > 0 ? `Default ($${formatUsd(defaultBudget)})` : 'No limit set'}
            placeholderTextColor={theme.textMuted}
            keyboardType="decimal-pad"
            accessibilityLabel="Work order budget limit in US dollars"
            style={[...inputStyle, styles.budget]}
          />
          {budgetError ? (
            <Text accessibilityRole="alert" style={{ color: theme.dangerText, fontSize: 12 }}>
              {budgetError}
            </Text>
          ) : null}
        </Field>
      ) : null}

      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: showAdvanced }}
        aria-expanded={showAdvanced}
        onPress={() => setShowAdvanced((v) => !v)}
        style={styles.disclosure}
      >
        <Text style={{ color: theme.primary, fontWeight: '700', fontSize: 13 }}>
          {showAdvanced ? 'Hide advanced options' : 'Advanced options'}
        </Text>
      </Pressable>

      {showAdvanced ? (
        <>
          <Field label="Tier">
            <ChoiceRow label="Tier" options={TIERS} value={tier} onChange={setTier} />
          </Field>
          <Field label="Priority">
            <ChoiceRow label="Priority" options={PRIORITIES} value={priority} onChange={setPriority} />
          </Field>
          <Field label="Tenant ID">
            <TextInput
              value={tenant}
              onChangeText={(value) => {
                autoFilledMetaRef.current.tenant = false;
                setTenant(value);
              }}
              placeholder="Tenant ID (optional)"
              placeholderTextColor={theme.textMuted}
              autoCapitalize="none"
              accessibilityLabel="Work order tenant ID"
              style={inputStyle}
            />
          </Field>
          <Field label="Data region">
            <TextInput
              value={region}
              onChangeText={(value) => {
                autoFilledMetaRef.current.region = false;
                setRegion(value);
              }}
              placeholder="Data region"
              placeholderTextColor={theme.textMuted}
              autoCapitalize="none"
              accessibilityLabel="Work order data region"
              style={inputStyle}
            />
          </Field>
          <Field label="Source reference">
            <TextInput
              {...ZERO_PHI_TEXT_INPUT_PROPS}
              value={source}
              onChangeText={setSource}
              placeholder="Source reference (optional)"
              placeholderTextColor={theme.textMuted}
              accessibilityLabel="Work order source reference"
              style={inputStyle}
            />
          </Field>
          <Field label="Command override">
            <TextInput
              {...ZERO_PHI_TEXT_INPUT_PROPS}
              value={command}
              onChangeText={setCommand}
              placeholder="Command override (optional)"
              placeholderTextColor={theme.textMuted}
              autoCapitalize="none"
              accessibilityLabel="Work order command override"
              style={inputStyle}
            />
          </Field>
          <View style={styles.row}>
            <Checkbox label="Codemod Only" checked={codemodOnly} onChange={setCodemodOnly} />
            <Checkbox label="Allow Auto-Merge" checked={autoMerge} onChange={setAutoMerge} />
          </View>
        </>
      ) : null}

      <Pressable
        accessibilityRole="button"
        disabled={!ready || submitWorkOrder.isPending}
        onPress={() => void submit()}
        style={[styles.btn, { backgroundColor: ready ? theme.primary : theme.border }]}
      >
        <Text style={{ color: ready ? theme.primaryText : theme.text, fontWeight: '700' }}>
          {submitWorkOrder.isPending ? 'Submitting...' : 'Submit Work Order'}
        </Text>
      </Pressable>
      {error ? (
        <Text accessibilityRole="alert" style={{ color: theme.dangerText, fontSize: 12 }}>
          {error}
        </Text>
      ) : null}
      {!canSubmit && submitHint ? (
        <Text style={[styles.meta, { color: theme.textMuted }]}>{submitHint}</Text>
      ) : null}
      {lastWorkflowId ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push(`/runs/${encodeURIComponent(lastWorkflowId)}` as never)}
        >
          <Text style={{ color: theme.primary, fontWeight: '700', fontSize: 13 }}>
            Dispatched workflow: {lastWorkflowId} →
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 12, padding: 14, gap: 14 },
  sectionTitle: { fontSize: 16, fontWeight: '700' },
  field: { gap: 6 },
  label: { fontSize: 13, fontWeight: '600' },
  meta: { fontSize: 12 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  chip: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
  suggestion: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
  input: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14 },
  textarea: { minHeight: 110, textAlignVertical: 'top' },
  budget: { maxWidth: 160 },
  disclosure: { alignSelf: 'flex-start', paddingVertical: 4 },
  checkboxRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  checkboxBox: {
    width: 18,
    height: 18,
    borderWidth: 1,
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btn: { alignSelf: 'flex-start', paddingHorizontal: 16, paddingVertical: 10, borderRadius: 8 },
});
