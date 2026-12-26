import React, { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  sanitizeDisplayText,
  SlideToConfirm,
  useTheme,
  ZERO_PHI_TEXT_INPUT_PROPS,
} from '@divergedev/remote-core';
import type { MutateActionTarget } from '../types';

export interface ParameterSheetProps {
  visible: boolean;
  action: MutateActionTarget | null;
  busy?: boolean;
  errorMessage?: string | null;
  fieldErrors?: Record<string, string>;
  onCancel: () => void;
  onSubmit: (inputs: Record<string, string>, reason: string) => void | Promise<void>;
}

export function ParameterSheet({
  visible,
  action,
  busy = false,
  errorMessage,
  fieldErrors,
  onCancel,
  onSubmit,
}: ParameterSheetProps) {
  const theme = useTheme();
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (!visible || !action) {
      return;
    }
    const defaults: Record<string, string> = {};
    for (const p of action.inputs ?? []) {
      defaults[p.key] = p.defaultValue ?? '';
    }
    setInputs(defaults);
    setReason('');
  }, [action, visible]);

  if (!visible || !action) {
    return null;
  }

  const isEmergency = action.riskClass === 'emergency_stop' || action.tone === 'danger';
  const title = sanitizeDisplayText(action.confirmTitle);
  const summary = sanitizeDisplayText(action.confirmSummary);
  const missingRequired = (action.inputs ?? []).some(
    (p) => p.required && !(inputs[p.key] ?? '').trim(),
  );
  const missingReason = Boolean(action.requireReason && !reason.trim());
  const submitDisabled = busy || missingRequired || missingReason;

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
            <Text style={[styles.title, { color: isEmergency ? theme.danger : theme.text }]}>
              {title}
            </Text>
            <Text style={[styles.summary, { color: theme.textMuted }]}>{summary}</Text>

            {errorMessage ? (
              <View style={[styles.errBox, { backgroundColor: theme.dangerBg, borderColor: theme.danger }]}>
                <Text style={[styles.errText, { color: theme.dangerText }]}>
                  {sanitizeDisplayText(errorMessage)}
                </Text>
              </View>
            ) : null}

            {(action.inputs ?? []).map((param) => {
              const val = inputs[param.key] ?? '';
              const fieldErr = fieldErrors?.[param.key];
              const label = sanitizeDisplayText(param.label);
              return (
                <View key={param.key} style={styles.field}>
                  <Text style={[styles.label, { color: theme.text }]}>
                    {label}
                    {param.required ? ' *' : ''}
                  </Text>
                  {param.inputType === 'select' && param.options ? (
                    <View style={styles.optionRow}>
                      {param.options.map((opt) => {
                        const selected = val === opt.value;
                        return (
                          <Pressable
                            key={opt.value}
                            accessibilityRole="button"
                            accessibilityState={{ selected }}
                            onPress={() => setInputs((prev) => ({ ...prev, [param.key]: opt.value }))}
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
                      onChangeText={(next) => setInputs((prev) => ({ ...prev, [param.key]: next }))}
                      keyboardType={param.inputType === 'number' ? 'decimal-pad' : 'default'}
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

            {isEmergency ? (
              <SlideToConfirm
                label={sanitizeDisplayText(action.label)}
                confirmLabel={title}
                requireReason={action.requireReason}
                danger
                busy={busy}
                disabled={missingRequired}
                onConfirm={(slideReason) => onSubmit(inputs, slideReason)}
              />
            ) : (
              <View style={styles.operateWrap}>
                {action.requireReason ? (
                  <View style={styles.field}>
                    <Text style={[styles.label, { color: theme.text }]}>Reason *</Text>
                    <TextInput
                      {...ZERO_PHI_TEXT_INPUT_PROPS}
                      value={reason}
                      onChangeText={setReason}
                      placeholder="Required for audit log"
                      placeholderTextColor={theme.textMuted}
                      accessibilityLabel="Audit reason"
                      style={[
                        styles.input,
                        {
                          backgroundColor: theme.surfaceAlt,
                          borderColor: theme.border,
                          color: theme.text,
                        },
                      ]}
                    />
                  </View>
                ) : null}
                <View style={styles.footerBtns}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={onCancel}
                    disabled={busy}
                    style={[styles.btn, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}
                  >
                    <Text style={[styles.btnText, { color: theme.text }]}>Cancel</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ disabled: submitDisabled }}
                    disabled={submitDisabled}
                    onPress={() => void onSubmit(inputs, reason.trim())}
                    style={[
                      styles.btn,
                      {
                        backgroundColor: theme.primary,
                        borderColor: theme.primary,
                        opacity: submitDisabled ? 0.5 : 1,
                      },
                    ]}
                  >
                    <Text style={[styles.btnText, { color: theme.primaryText }]}>
                      {busy ? 'Submitting...' : sanitizeDisplayText(action.label)}
                    </Text>
                  </Pressable>
                </View>
              </View>
            )}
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
    maxHeight: '85%',
  },
  content: {
    padding: 16,
    gap: 12,
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
  },
  summary: {
    fontSize: 14,
    lineHeight: 20,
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
  operateWrap: {
    gap: 12,
  },
  footerBtns: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
  },
  btn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    minHeight: 44,
    justifyContent: 'center',
  },
  btnText: {
    fontSize: 14,
    fontWeight: '700',
  },
});
