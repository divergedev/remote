import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import {
  assertAllowedUploadContentType,
  assertNoSensitiveData,
  checkTextForSensitiveData,
  ClientDlpBlockedError,
  decodeAllowedAttachmentBytes,
  parseConvergeError,
  useSessionStore,
} from '@divergedev/remote-core';
import {
  useAttachMissionSource,
  useProposeFactoryRule,
  useSaveTemplate,
  useSendMissionChat,
} from '@divergedev/remote-plugin-converge/api/queries';
import { useGuideDivergeTask } from '@divergedev/remote-plugin-diverge/api/queries';

const mockGuideTask = jest.fn();
const mockSendMissionChat = jest.fn();
const mockAttachMissionSource = jest.fn();
const mockProposeFactoryRule = jest.fn();
const mockSaveTemplate = jest.fn();

jest.mock('@connectrpc/connect', () => {
  const actual = jest.requireActual('@connectrpc/connect');
  return {
    ...actual,
    createClient: () => ({
      guideTask: mockGuideTask,
      sendMissionChat: mockSendMissionChat,
      attachMissionSource: mockAttachMissionSource,
      proposeFactoryRule: mockProposeFactoryRule,
      saveTemplate: mockSaveTemplate,
    }),
  };
});

describe('client-side zero-PHI pre-flight DLP guard', () => {
  beforeEach(() => {
    mockGuideTask.mockReset();
    mockSendMissionChat.mockReset();
    mockAttachMissionSource.mockReset();
    mockProposeFactoryRule.mockReset();
    mockSaveTemplate.mockReset();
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
    expect(() => assertAllowedUploadContentType('', true)).toThrow(ClientDlpBlockedError);
    expect(() => assertAllowedUploadContentType('', false)).not.toThrow();
    expect(() => assertAllowedUploadContentType('application/json', true)).not.toThrow();
    expect(() => assertAllowedUploadContentType('text/plain', true)).not.toThrow();
  });

  it('scans emails in linear time and catches HL7 inside Markdown backticks', () => {
    const start = Date.now();
    expect(checkTextForSensitiveData('a.'.repeat(32000))).toEqual([]);
    expect(Date.now() - start).toBeLessThan(250);
    expect(checkTextForSensitiveData('Contact patient@example.org.')).toContain('pii_email_pattern');

    expect(checkTextForSensitiveData('check `PID|1||99887766^^^HOSP^MR||DOE^JANE`')).toContain(
      'phi_hl7_pid',
    );
    expect(checkTextForSensitiveData('note `MSH|^~\\&|ADT|HOSP|LAB|SYS`')).toContain('phi_hl7_msh');
    expect(checkTextForSensitiveData('lab `OBX|1|NM|718-7^Hgb||13.5|g/dL`')).toContain(
      'phi_hl7_segment',
    );
  });

  it('rejects spoofed binary bytes, invalid UTF-8, and unsupported charsets while decoding normalized JSON', () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const invalidUtf8 = new Uint8Array([0xff, 0xfe, 0xfd]);
    const jsonBytes = new TextEncoder().encode('{"ssn":"123-45-6789"}');

    expect(() => decodeAllowedAttachmentBytes(pngBytes, 'text/plain')).toThrow(ClientDlpBlockedError);
    expect(() => decodeAllowedAttachmentBytes(invalidUtf8, 'text/plain')).toThrow(
      ClientDlpBlockedError,
    );
    expect(() =>
      decodeAllowedAttachmentBytes(jsonBytes, 'text/plain; charset=utf-16'),
    ).toThrow(ClientDlpBlockedError);

    const decoded = decodeAllowedAttachmentBytes(jsonBytes, 'Application/JSON; charset=utf-8');
    expect(checkTextForSensitiveData(decoded)).toContain('phi_ssn_pattern');
  });

  it('blocks attachment spoofing, missing contentType on bytes, and PHI in repo target fields', async () => {
    const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const wrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(QueryClientProvider, { client: qc }, children);

    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const jsonBytes = new TextEncoder().encode('{"ssn":"123-45-6789"}');

    const { result: attachResult } = await renderHook(() => useAttachMissionSource(), { wrapper });
    await act(async () => {
      await expect(
        attachResult.current.mutateAsync({
          missionId: 'm-1',
          kind: 'upload',
          url: '',
          title: 'payload',
          content: '',
          contentType: 'Application/JSON; charset=utf-8',
          data: jsonBytes,
        }),
      ).rejects.toBeInstanceOf(ClientDlpBlockedError);
      await expect(
        attachResult.current.mutateAsync({
          missionId: 'm-1',
          kind: 'upload',
          url: '',
          title: 'spoofed',
          content: '',
          contentType: 'text/plain',
          data: pngBytes,
        }),
      ).rejects.toBeInstanceOf(ClientDlpBlockedError);
      await expect(
        attachResult.current.mutateAsync({
          missionId: 'm-1',
          kind: 'upload',
          url: '',
          title: 'missing-type',
          content: '',
          data: jsonBytes,
        }),
      ).rejects.toBeInstanceOf(ClientDlpBlockedError);
    });
    expect(mockAttachMissionSource).not.toHaveBeenCalled();

    const { result: ruleResult } = await renderHook(() => useProposeFactoryRule(), { wrapper });
    await act(async () => {
      await expect(
        ruleResult.current.mutateAsync({
          missionId: 'm-1',
          workflowId: 'wf-1',
          title: 'Clean title',
          category: 'convention',
          targetRepo: 'org/repo-123-45-6789',
          ruleMarkdown: 'Always validate input.',
          rationale: 'Consistency',
        }),
      ).rejects.toBeInstanceOf(ClientDlpBlockedError);
    });
    expect(mockProposeFactoryRule).not.toHaveBeenCalled();

    const { result: tplResult } = await renderHook(() => useSaveTemplate(), { wrapper });
    await act(async () => {
      await expect(
        tplResult.current.mutateAsync({
          name: 'Clean template',
          description: 'Standard template',
          lane: 0 as never,
          defaultTier: 0 as never,
          targetRepos: ['org/repo', 'mrn:123456'],
          promptTemplate: 'Fix bug safely.',
        }),
      ).rejects.toBeInstanceOf(ClientDlpBlockedError);
    });
    expect(mockSaveTemplate).not.toHaveBeenCalled();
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
