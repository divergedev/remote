export type SensitiveDataViolation =
  | 'private_key_material'
  | 'secret_token_pattern'
  | 'phi_ssn_pattern'
  | 'pii_email_pattern'
  | 'pii_phone_pattern'
  | 'phi_hl7_msh'
  | 'phi_hl7_pid'
  | 'phi_hl7_segment'
  | 'phi_mrn_pattern'
  | 'phi_patient_dob'
  | 'phi_patient_identifier'
  | 'phi_fhir_resource'
  | 'phi_clinical_identifier'
  | 'phi_encoded_hl7'
  | 'binary_image_disallowed';

const CHECKS: readonly { pattern: RegExp; code: SensitiveDataViolation }[] = [
  { pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/, code: 'private_key_material' },
  { pattern: /\b(?:glpat-|ghp_|github_pat_|AIza|sk-)[A-Za-z0-9_-]+/, code: 'secret_token_pattern' },
  { pattern: /\b\d{3}-\d{2}-\d{4}\b/, code: 'phi_ssn_pattern' },
  { pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/, code: 'pii_email_pattern' },
  { pattern: /(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/, code: 'pii_phone_pattern' },
  { pattern: /(?:^|[\s:;,"'(])MSH\|[^\r\n]*/m, code: 'phi_hl7_msh' },
  { pattern: /(?:^|[\s:;,"'(])PID\|[^\r\n]*/m, code: 'phi_hl7_pid' },
  { pattern: /(?:^|[\s:;,"'(])(?:OBX|OBR|PV1|NK1)\|[^\r\n]*/m, code: 'phi_hl7_segment' },
  {
    pattern: /\b(?:mrn|medical[\s_-]?record[\s_-]?(?:number|no|id))\s*[:=#]?\s*[A-Z0-9-]{4,}/i,
    code: 'phi_mrn_pattern',
  },
  {
    pattern:
      /\b(?:dob|date[\s_-]?of[\s_-]?birth|patient[\s_-]?birth(?:date)?)\s*[:=#]?\s*(?:\d{4}[-/]\d{2}[-/]\d{2}|\d{2}[-/]\d{2}[-/]\d{4})/i,
    code: 'phi_patient_dob',
  },
  {
    pattern: /\b(?:patient[\s_-]?name|patient[\s_-]?id|first[\s_-]?name|last[\s_-]?name)\s*[:=#]\s*\S+/i,
    code: 'phi_patient_identifier',
  },
  {
    pattern:
      /"resourceType"\s*:\s*"(?:Patient|Observation|DiagnosticReport|DocumentReference|Condition|Encounter|MedicationRequest|AllergyIntolerance)"/i,
    code: 'phi_fhir_resource',
  },
  {
    pattern: /\b(?:acc(?:ession)?|enc(?:ounter)?|chart)[\s_-]?(?:number|no|id)\s*[:=#]\s*[A-Z0-9-]{4,}/i,
    code: 'phi_clinical_identifier',
  },
  { pattern: /(?:TVNIf|UElEf)[A-Za-z0-9+/=]{6,}/, code: 'phi_encoded_hl7' },
];

/**
 * Thrown client-side before any network request leaves the device when a field
 * matches deterministic secret, PII, or PHI patterns.
 * Messages contain only field names and rule codes — never raw input text.
 */
export class ClientDlpBlockedError extends Error {
  readonly code = 'CLIENT_DLP_BLOCKED';
  readonly field: string;
  readonly violations: SensitiveDataViolation[];

  constructor(field: string, violations: SensitiveDataViolation[]) {
    const unique = Array.from(new Set(violations)).sort();
    super(`Blocked before sending: "${field}" matched sensitive data policy (${unique.join(', ')}).`);
    this.name = 'ClientDlpBlockedError';
    this.field = field;
    this.violations = unique;
  }
}

/**
 * Returns sorted deduplicated policy violation codes for raw text.
 */
export function checkTextForSensitiveData(raw: string): SensitiveDataViolation[] {
  if (!raw || !raw.trim()) {
    return [];
  }
  const hits: SensitiveDataViolation[] = [];
  for (const check of CHECKS) {
    if (check.pattern.test(raw)) {
      hits.push(check.code);
    }
  }
  if (hits.length === 0) {
    return [];
  }
  return Array.from(new Set(hits)).sort();
}

/**
 * Fail-closed client-side pre-flight check across named input fields.
 * Throws ClientDlpBlockedError on the first field with sensitive-data hits.
 */
export function assertNoSensitiveData(fields: Record<string, string | undefined | null>): void {
  for (const [field, value] of Object.entries(fields)) {
    if (!value) {
      continue;
    }
    const hits = checkTextForSensitiveData(value);
    if (hits.length > 0) {
      throw new ClientDlpBlockedError(field, hits);
    }
  }
}

/**
 * Rejects binary image uploads (and any non-text/non-JSON binary attachments) before upload
 * so uninspected screenshots of clinical screens never leave the device.
 */
export function assertAllowedUploadContentType(
  contentType?: string | null,
  hasBinaryData?: boolean,
): void {
  if (!hasBinaryData) {
    return;
  }
  const media = (contentType ?? '').split(';', 1)[0].trim().toLowerCase();
  if (!media) {
    return;
  }
  if (media.startsWith('image/')) {
    throw new ClientDlpBlockedError('attachment', ['binary_image_disallowed']);
  }
  if (!media.startsWith('text/') && media !== 'application/json') {
    throw new ClientDlpBlockedError('attachment', ['binary_image_disallowed']);
  }
}

/**
 * Shared React Native TextInput props to prevent OS keyboard learning, spell-check
 * caching, and autofill storage on free-text control-plane inputs.
 */
export const ZERO_PHI_TEXT_INPUT_PROPS = {
  autoCorrect: false,
  spellCheck: false,
  autoComplete: 'off' as const,
  importantForAutofill: 'no' as const,
  textContentType: 'none' as const,
};
