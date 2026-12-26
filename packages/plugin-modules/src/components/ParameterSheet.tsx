import React, { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  sanitizeDisplayText,
  SlideToConfirm,
  useTheme,
  ZERO_PHI_TEXT_INPUT_PROPS,
} from '@divergedev/remote-core';
import type { ActionItem, MutateTarget } from '../types';

export interface ParameterSheetProps {
  visible: boolean;
  action: ActionItem | null;
  moduleAttribution?: string;
  busy?: boolean;
  stale?: boolean;
  errorMessage?: string | null;
  fieldErrors?: Record<string, string>;
  onRefreshState?: () => void;
  onCancel: () => void;
  onSubmit: (inputs: Record<string, string>, reason: string) => void | Promise<void>;
}

export function ParameterSheet({
  visible,
  action,
  moduleAttribution,
  busy = false,
  stale = false,
  errorMessage,
  fieldErrors,
  onRefreshState,
  onCancel,
  onSubmit,
}: ParameterSheetProps) {
  const theme = useTheme();
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const lastOpenedKeyRef = useRef<string | null>(null);

  const mutate: MutateTarget | null =
    action && action.target.type === 'mutate' ? action.target : null;
  const openKey = visible && mutate ? mutate.actionId : null;

  // Preserve dirty drafts when action metadata refreshes for the same actionId (e.g. VIEW_STALE).
  useEffect(() => {
    if (!openKey || !mutate) {
      lastOpenedKeyRef.current = null;
      return;
    }
    if (lastOpenedKeyRef.current === openKey) {
      return;
    }
    lastOpenedKeyRef.current = openKey;
    const defaults: Record<string, string> = {};
    for (const input of mutate.inputs ?? []) {
      defaults[input.name] = input.defaultValue ?? '';
    }
    setInputs(defaults);
    setReason('');
  }, [mutate, openKey]);

  if (!visible || !action || !mutate) {
    return null;
  }

  const isEmergency = mutate.actionClass === 'emergency_stop' || action.tone === 'danger';
  const requireReason = mutate.confirm === 'slide_with_reason';
  const title = sanitizeDisplayText(mutate.confirmTitle);
  const summary = sanitizeDisplayText(mutate.confirmSummary);
  const missingRequired = (mutate.inputs ?? []).some(
    (p) => p.required && !(inputs[p.name] ?? '').trim(),
  );
  const missingReason = requireReason && !reason.trim();
  const sliderDisabled = busy || stale || missingRequired || missingReason;
  const reasonError = fieldErrors?.reason;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onCancel}>
      <View style={styles.backdrop}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close action sheet"
          onPress={onCancel}
          style={StyleSheet.absoluteFill}
        />
        <View
          role="dialog"
          aria-modal={true}
          style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border }]}
        >
          <ScrollView contentContainerStyle={styles.content}>
            {moduleAttribution ? (
              <Text style={[styles.attribution, { color: theme.textMuted }]}>
                {sanitizeDisplayText(moduleAttribution)}
              </Text>
            ) : null}
            <Text style={[styles.title, { color: isEmergency ? theme.danger : theme.text }]}>
              {title}
            </Text>
            <Text style={[styles.summary, { color: theme.textMuted }]}>{summary}</Text>

            {stale ? (
              <View style={[styles.staleBox, { backgroundColor: theme.warnBg, borderColor: theme.warn }]}>
                <Text style={[styles.staleText, { color: theme.warnText }]}>
                  State updated — refresh to review before sliding. Your inputs are preserved.
                </Text>
                {onRefreshState ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Refresh state"
                    onPress={onRefreshState}
                    style={[styles.refreshBtn, { borderColor: theme.warn, backgroundColor: theme.surface }]}
                  >
                    <Text style={[styles.refreshBtnText, { color: theme.text }]}>Refresh state</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}

            {errorMessage ? (
              <View style={[styles.errBox, { backgroundColor: theme.dangerBg, borderColor: theme.danger }]}>
                <Text style={[styles.errText, { color: theme.dangerText }]}>
                  {sanitizeDisplayText(errorMessage)}
                </Text>
              </View>
            ) : null}

            {(mutate.inputs ?? []).slice(0, 4).map((param) => {
              const val = inputs[param.name] ?? '';
              const fieldErr = fieldErrors?.[param.name];
              const label = sanitizeDisplayText(param.label);
              return (
                <View key={param.name} style={styles.field}>
                  <Text style={[styles.label, { color: theme.text }]}>
                    {label}
                    {param.required ? ' *' : ''}
                  </Text>
                  {param.type === 'select' && param.options ? (
                    <View style={styles.optionRow}>
                      {param.options.map((opt) => {
                        const selected = val === opt.value;
                        return (
                          <Pressable
                            key={opt.value}
                            accessibilityRole="button"
                            accessibilityState={{ selected }}
                            onPress={() => setInputs((prev) => ({ ...prev, [param.name]: opt.value }))}
                            style={[
                              styles.optionBtn,
                              {
                                backgroundColor: selected ? theme.primary : theme.surfaceAlt,
                                borderColor: selected ? theme.primary : theme.border,
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.optionText,
                                { color: selected ? theme.primaryText : theme.text },
                              ]}
                            >
                              {sanitizeDisplayText(opt.label)}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  ) : (
                    <TextInput
                      {...ZERO_PHI_TEXT_INPUT_PROPS}
                      value={val}
                      onChangeText={(next) => setInputs((prev) => ({ ...prev, [param.name]: next }))}
                      keyboardType={param.type === 'number' ? 'decimal-pad' : 'default'}
                      placeholder={param.placeholder ? sanitizeDisplayText(param.placeholder) : undefined}
                      placeholderTextColor={theme.textMuted}
                      accessibilityLabel={label}
                      style={[
                        styles.input,
                        {
                          backgroundColor: theme.surfaceAlt,
                          borderColor: fieldErr ? theme.danger : theme.border,
                          color: theme.text,
                        },
                      ]}
                    />
                  )}
                  {fieldErr ? (
                    <Text style={[styles.fieldErr, { color: theme.danger }]}>
                      {sanitizeDisplayText(fieldErr)}
                    </Text>
                  ) : null}
                </View>
              );
            })}

            {requireReason ? (
              <View style={styles.field}>
                <Text style={[styles.label, { color: theme.text }]}>Reason *</Text>
                <TextInput
                  {...ZERO_PHI_TEXT_INPUT_PROPS}
                  value={reason}
                  onChangeText={setReason}
                  placeholder={
                    mutate.reasonPlaceholder
                      ? sanitizeDisplayText(mutate.reasonPlaceholder)
                      : 'Required for audit log'
                  }
                  placeholderTextColor={theme.textMuted}
                  accessibilityLabel="Reason"
                  style={[
                    styles.input,
                    {
                      backgroundColor: theme.surfaceAlt,
                      borderColor: reasonError ? theme.danger : theme.border,
                      color: theme.text,
                    },
                  ]}
                />
                {reasonError ? (
                  <Text style={[styles.fieldErr, { color: theme.danger }]}>
                    {sanitizeDisplayText(reasonError)}
                  </Text>
                ) : null}
              </View>
            ) : null}

            {/* Always enforce SlideToConfirm on ALL mutate actions (never single-tap submit). */}
            <SlideToConfirm
              label={sanitizeDisplayText(action.label)}
              confirmLabel={title}
              requireReason={false}
              danger={isEmergency}
              busy={busy}
              disabled={sliderDisabled}
              onConfirm={() => onSubmit(inputs, reason.trim())}
            />

            <Pressable
              accessibilityRole="button"
              onPress={onCancel}
              disabled={busy}
              style={[styles.cancelBtn, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}
            >
              <Text style={[styles.cancelText, { color: theme.text }]}>Cancel</Text>
            </Pressable>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  sheet: {
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderWidth: 1,
    maxHeight: '88%',
  },
  content: {
    padding: 16,
    gap: 12,
  },
  attribution: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.3,
    textTransform: 'uppercase',
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
  },
  summary: {
    fontSize: 14,
    lineHeight: 20,
  },
  staleBox: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    gap: 8,
  },
  staleText: {
    fontSize: 12,
    fontWeight: '600',
  },
  refreshBtn: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  refreshBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  errBox: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
  },
  errText: {
    fontSize: 13,
    fontWeight: '600',
  },
  field: {
    gap: 6,
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  fieldErr: {
    fontSize: 12,
    fontWeight: '600',
  },
  optionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  optionBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  optionText: {
    fontSize: 13,
    fontWeight: '600',
  },
  cancelBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
    minHeight: 40,
    justifyContent: 'center',
  },
  cancelText: {
    fontSize: 13,
    fontWeight: '700',
  },
});
