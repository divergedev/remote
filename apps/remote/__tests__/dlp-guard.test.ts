import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import {
  assertAllowedUploadContentType,
  assertNoSensitiveData,
  checkTextForSensitiveData,
  ClientDlpBlockedError,
  parseConvergeError,
  useSessionStore,
} from '@divergedev/remote-core';
import { useSendMissionChat } from '@divergedev/remote-plugin-converge/api/queries';
import { useGuideDivergeTask } from '@divergedev/remote-plugin-diverge/api/queries';

const mockGuideTask = jest.fn();
const mockSendMissionChat = jest.fn();

jest.mock('@connectrpc/connect', () => {
  const actual = jest.requireActual('@connectrpc/connect');
  return {
    ...actual,
    createClient: () => ({
      guideTask: mockGuideTask,
      sendMissionChat: mockSendMissionChat,
    }),
  };
});

describe('client-side zero-PHI pre-flight DLP guard', () => {
  beforeEach(() => {
    mockGuideTask.mockReset();
    mockSendMissionChat.mockReset();
    useSessionStore.setState({
      pairedCells: [
        {
          id: 'cell-1',
          plane: 'converge',
          apiBaseUrl: 'https://converge.example.test',
          webBaseUrl: 'https://converge.example.test',
          universalLinkHost: 'converge.example.test',
          issuer: 'https://id.example.test',
          mobileClientId: 'mobile-client',
          scopes: ['openid'],
          redirectUri: 'diverge-remote://callback',
          cellRegion: 'us-central1',
          displayName: 'Dev',
        },
        {
          id: 'div-1',
          plane: 'diverge',
          apiBaseUrl: 'https://diverge.example.test',
          webBaseUrl: 'https://diverge.example.test',
          universalLinkHost: 'diverge.example.test',
          issuer: 'https://id.example.test',
          mobileClientId: 'mobile-client',
          scopes: ['openid'],
          redirectUri: 'diverge-remote://callback',
          cellRegion: 'us-central1',
          displayName: 'Diverge Dev',
        },
      ],
      activeCellUrl: 'https://converge.example.test',
      sessionEpoch: 1,
      lastError: null,
    });
  });

  it('detects secrets, PII, HL7, FHIR, clinical IDs, and encoded HL7 while allowing clean prompts', () => {
    const cases: [string, string][] = [
      ['-----BEGIN RSA PRIVATE KEY-----\nabc', 'private_key_material'],
      ['token glpat-synthetic12345', 'secret_token_pattern'],
      ['ssn 123-45-6789', 'phi_ssn_pattern'],
      ['email patient@example.org', 'pii_email_pattern'],
      ['call 512-555-0199', 'pii_phone_pattern'],
      ['MSH|^~\\&|ADT|HOSP|LAB|SYS|20261217||ADT^A01|123|P|2.5', 'phi_hl7_msh'],
      ['PID|1||99887766^^^HOSP^MR||DOE^JANE||19800101|F', 'phi_hl7_pid'],
      ['OBX|1|NM|718-7^Hemoglobin||13.5|g/dL', 'phi_hl7_segment'],
      ['MRN: A12345678', 'phi_mrn_pattern'],
      ['dob: 1984-07-12', 'phi_patient_dob'],
      ['patient_name: Jane Doe', 'phi_patient_identifier'],
      ['{"resourceType":"Patient","id":"p1"}', 'phi_fhir_resource'],
      ['accession_id: ACC99881', 'phi_clinical_identifier'],
      ['TVNIfF5+XCZ8QURUfA==', 'phi_encoded_hl7'],
    ];

    for (const [raw, expected] of cases) {
      expect(checkTextForSensitiveData(raw)).toContain(expected);
    }

    expect(
      checkTextForSensitiveData('Fix port 54321 timeout on https://example.com/org/repo/issues/12345'),
    ).toEqual([]);
  });

  it('never leaks raw sensitive input in ClientDlpBlockedError messages', () => {
    const secret = '123-45-6789';
    try {
      assertNoSensitiveData({ instructions: `debug record ${secret}` });
      throw new Error('expected ClientDlpBlockedError');
    } catch (err) {
      expect(err).toBeInstanceOf(ClientDlpBlockedError);
      expect((err as Error).message).not.toContain(secret);
      expect((err as Error).message).toContain('phi_ssn_pattern');
      const parsed = parseConvergeError(err);
      expect(parsed.kind).toBe('DLP_BLOCKED');
      expect(parsed.retryable).toBe(false);
    }
  });

  it('classifies server DLP rejections as DLP_BLOCKED without echoing raw text', () => {
    const parsed = parseConvergeError(new Error('invalid_argument: chat rejected by DLP policy (phi_mrn_pattern)'));
    expect(parsed.kind).toBe('DLP_BLOCKED');
    expect(parsed.code).toBe('DLP_BLOCKED');
    expect(parsed.retryable).toBe(false);
  });

  it('blocks binary image uploads pre-flight', () => {
    expect(() => assertAllowedUploadContentType('image/png', true)).toThrow(ClientDlpBlockedError);
    expect(() => assertAllowedUploadContentType('image/webp', true)).toThrow(ClientDlpBlockedError);
    expect(() => assertAllowedUploadContentType('application/pdf', true)).toThrow(ClientDlpBlockedError);
    expect(() => assertAllowedUploadContentType('application/json', true)).not.toThrow();
    expect(() => assertAllowedUploadContentType('text/plain', true)).not.toThrow();
  });

  it('blocks useGuideDivergeTask and useSendMissionChat before invoking transport', async () => {
    const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const wrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(QueryClientProvider, { client: qc }, children);

    const { result: divergeResult } = await renderHook(() => useGuideDivergeTask(), { wrapper });
    await act(async () => {
      await expect(
        divergeResult.current.mutateAsync({
          namespace: 'default',
          name: 'task-1',
          message: 'check PID|1||99887766^^^HOSP^MR||DOE^JANE',
        }),
      ).rejects.toBeInstanceOf(ClientDlpBlockedError);
    });
    expect(mockGuideTask).not.toHaveBeenCalled();

    const { result: convergeResult } = await renderHook(() => useSendMissionChat(), { wrapper });
    await act(async () => {
      await expect(
        convergeResult.current.mutateAsync({
          missionId: 'm-1',
          bodyMarkdown: 'patient SSN 123-45-6789 broke lookup',
        }),
      ).rejects.toBeInstanceOf(ClientDlpBlockedError);
    });
    expect(mockSendMissionChat).not.toHaveBeenCalled();
  });
});
