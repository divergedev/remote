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

const EMAIL_LOCAL_CHAR = /[A-Za-z0-9._%+-]/;
const EMAIL_DOMAIN_CHAR = /[A-Za-z0-9.-]/;
const EMAIL_TLD = /^[A-Za-z]{2,}$/;
const ALLOWED_TEXT_CHARSETS = new Set(['utf-8', 'utf8', 'us-ascii', 'ascii']);

const BINARY_MAGIC_HEADERS: readonly { offset: number; bytes: readonly number[] }[] = [
  { offset: 0, bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] }, // PNG
  { offset: 0, bytes: [0xff, 0xd8, 0xff] }, // JPEG
  { offset: 0, bytes: [0x47, 0x49, 0x46, 0x38] }, // GIF
  { offset: 0, bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] }, // PDF
];

const CHECKS: readonly { pattern: RegExp; code: SensitiveDataViolation }[] = [
  { pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/, code: 'private_key_material' },
  { pattern: /\b(?:glpat-|ghp_|github_pat_|AIza|sk-)[A-Za-z0-9_-]+/, code: 'secret_token_pattern' },
  { pattern: /\b\d{3}-\d{2}-\d{4}\b/, code: 'phi_ssn_pattern' },
  { pattern: /(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/, code: 'pii_phone_pattern' },
  { pattern: /(?:^|[\s:;,"'(`\[{<*_~])MSH\|[^\r\n]*/m, code: 'phi_hl7_msh' },
  { pattern: /(?:^|[\s:;,"'(`\[{<*_~])PID\|[^\r\n]*/m, code: 'phi_hl7_pid' },
  { pattern: /(?:^|[\s:;,"'(`\[{<*_~])(?:OBX|OBR|PV1|NK1)\|[^\r\n]*/m, code: 'phi_hl7_segment' },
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

function containsEmailPattern(raw: string): boolean {
  let idx = raw.indexOf('@');
  while (idx !== -1) {
    let left = idx;
    while (left > 0 && EMAIL_LOCAL_CHAR.test(raw[left - 1])) {
      left -= 1;
    }
    const localLen = idx - left;

    let right = idx + 1;
    while (right < raw.length && EMAIL_DOMAIN_CHAR.test(raw[right])) {
      right += 1;
    }
    let domain = raw.slice(idx + 1, right);
    while (domain.endsWith('.')) {
      domain = domain.slice(0, -1);
    }

    if (
      localLen > 0 &&
      domain.length >= 4 &&
      domain.length <= 253 &&
      !domain.startsWith('.') &&
      !domain.startsWith('-') &&
      !domain.endsWith('-') &&
      !domain.includes('..')
    ) {
      const lastDot = domain.lastIndexOf('.');
      if (lastDot > 0 && EMAIL_TLD.test(domain.slice(lastDot + 1))) {
        return true;
      }
    }

    idx = raw.indexOf('@', right > idx + 1 ? right : idx + 1);
  }
  return false;
}

function hasMagicBytes(data: Uint8Array, offset: number, expected: readonly number[]): boolean {
  if (data.length < offset + expected.length) {
    return false;
  }
  for (let i = 0; i < expected.length; i += 1) {
    if (data[offset + i] !== expected[i]) {
      return false;
    }
  }
  return true;
}

function isBinaryPayload(data: Uint8Array): boolean {
  for (const sig of BINARY_MAGIC_HEADERS) {
    if (hasMagicBytes(data, sig.offset, sig.bytes)) {
      return true;
    }
  }
  // WebP: "RIFF" at 0..3 and "WEBP" at 8..11
  if (
    hasMagicBytes(data, 0, [0x52, 0x49, 0x46, 0x46]) &&
    hasMagicBytes(data, 8, [0x57, 0x45, 0x42, 0x50])
  ) {
    return true;
  }
  for (let i = 0; i < data.length; i += 1) {
    if (data[i] === 0) {
      return true;
    }
  }
  return false;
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
  if (containsEmailPattern(raw)) {
    hits.push('pii_email_pattern');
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
 * Returns the lowercase base media type (parameters stripped).
 */
export function normalizeMediaType(contentType?: string | null): string {
  return (contentType ?? '').split(';', 1)[0].trim().toLowerCase();
}

function extractCharset(contentType?: string | null): string | null {
  const parts = (contentType ?? '').split(';').slice(1);
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq === -1) {
      continue;
    }
    const key = part.slice(0, eq).trim().toLowerCase();
    if (key === 'charset') {
      const value = part
        .slice(eq + 1)
        .trim()
        .replace(/^"(.*)"$/, '$1')
        .toLowerCase();
      return value || null;
    }
  }
  return null;
}

/**
 * Rejects binary image uploads (and any missing, unsupported, or non-text/non-JSON
 * binary attachments) before upload so uninspected screenshots of clinical screens
 * never leave the device.
 */
export function assertAllowedUploadContentType(
  contentType?: string | null,
  hasBinaryData?: boolean,
): string {
  const media = normalizeMediaType(contentType);
  if (!hasBinaryData) {
    return media;
  }
  if (!media || media.startsWith('image/') || (!media.startsWith('text/') && media !== 'application/json')) {
    throw new ClientDlpBlockedError('attachment', ['binary_image_disallowed']);
  }
  const charset = extractCharset(contentType);
  if (charset && !ALLOWED_TEXT_CHARSETS.has(charset)) {
    throw new ClientDlpBlockedError('attachment', ['binary_image_disallowed']);
  }
  return media;
}

/**
 * Validates attachment media type, rejects binary magic bytes / NUL bytes, and
 * strictly decodes UTF-8 so spoofed binary payloads cannot bypass client DLP checks.
 */
export function decodeAllowedAttachmentBytes(
  data: Uint8Array,
  contentType?: string | null,
): string {
  if (data.length === 0) {
    return '';
  }
  assertAllowedUploadContentType(contentType, true);
  if (isBinaryPayload(data)) {
    throw new ClientDlpBlockedError('attachment', ['binary_image_disallowed']);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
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
