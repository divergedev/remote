import { Code, ConnectError } from '@connectrpc/connect';
import {
  bytesToBase64,
  extractConfirmationUrl,
  isTrustedConfirmationUrl,
  parseConvergeError,
} from '@divergedev/remote-core/api/errors';

describe('parseConvergeError', () => {
  it('classifies all 9 operational error modes', () => {
    expect(parseConvergeError(new ConnectError('down', Code.Unavailable)).kind).toBe('NETBIRD_OR_CELL_UNREACHABLE');
    expect(parseConvergeError(new ConnectError('REDIRECT_BLOCKED: 302', Code.FailedPrecondition)).kind).toBe(
      'REDIRECT_BLOCKED',
    );
    expect(parseConvergeError(new ConnectError('expired', Code.Unauthenticated)).kind).toBe('UNAUTHENTICATED');

    const human = parseConvergeError(
      new ConnectError('HUMAN_CONFIRMATION_REQUIRED: web required (confirm at: https://studio.example.com/ui/ops)', Code.PermissionDenied),
      { allowedOrigin: 'https://studio.example.com', plane: 'converge' },
    );
    expect(human.kind).toBe('HUMAN_CONFIRMATION_REQUIRED');
    expect(human.confirmationUrl).toBe('https://studio.example.com/ui/ops');

    const passkey = parseConvergeError(new ConnectError('PASSKEY_REQUIRED: need hwk', Code.PermissionDenied));
    expect(passkey.kind).toBe('PASSKEY_REQUIRED');
    expect(passkey.requiresPasskey).toBe(true);
    expect(passkey.requiresStepUp).toBe(true);

    const fresh = parseConvergeError(new ConnectError('FRESH_AUTH_REQUIRED: >15m', Code.PermissionDenied));
    expect(fresh.kind).toBe('FRESH_AUTH_REQUIRED');
    expect(fresh.requiresStepUp).toBe(true);
    expect(fresh.requiresPasskey).toBe(false);

    expect(parseConvergeError(new ConnectError('no role', Code.PermissionDenied)).kind).toBe('PERMISSION_DENIED');
    expect(parseConvergeError(new ConnectError('slow down', Code.ResourceExhausted)).kind).toBe('RATE_LIMITED');
    expect(parseConvergeError(new ConnectError('boom', Code.Internal)).kind).toBe('INTERNAL');
  });

  it('drops unsafe, untrusted-origin, non-HTTPS, and module confirmation URLs', () => {
    const js = parseConvergeError(
      new ConnectError('HUMAN_CONFIRMATION_REQUIRED (confirm at: javascript:alert(1))', Code.PermissionDenied),
    );
    expect(js.confirmationUrl).toBeUndefined();

    expect(
      extractConfirmationUrl('err (confirm at: https://evil.example.com/phish)', {
        allowedOrigin: 'https://studio.example.com',
      }),
    ).toBeUndefined();

    expect(
      extractConfirmationUrl('err (confirm at: https://studio.example.com/ui/ops)', {
        allowedOrigin: 'https://studio.example.com',
        plane: 'module',
      }),
    ).toBeUndefined();

    expect(
      extractConfirmationUrl('err (confirm at: http://studio.example.com/ui/ops)'),
    ).toBeUndefined();

    expect(
      extractConfirmationUrl('err (confirm at: http://127.0.0.1:5273/ui/ops)'),
    ).toBeUndefined();

    expect(
      extractConfirmationUrl('err (confirm at: http://127.0.0.1:5273/ui/ops)', {
        allowInsecureLoopback: true,
        allowedOrigin: 'http://127.0.0.1:5273',
      }),
    ).toBe('http://127.0.0.1:5273/ui/ops');

    // Fail closed when allowedOrigin is omitted.
    expect(isTrustedConfirmationUrl('https://studio.example.com/ui/ops')).toBe(false);
    expect(
      parseConvergeError(
        new ConnectError(
          'HUMAN_CONFIRMATION_REQUIRED (confirm at: https://studio.example.com/ui/ops)',
          Code.PermissionDenied,
        ),
      ).confirmationUrl,
    ).toBeUndefined();
  });
});

describe('bytesToBase64', () => {
  const originalBtoa = globalThis.btoa;

  afterEach(() => {
    if (originalBtoa === undefined) {
      delete (globalThis as { btoa?: typeof globalThis.btoa }).btoa;
    } else {
      globalThis.btoa = originalBtoa;
    }
  });

  function makePatternBytes(length: number): Uint8Array {
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i += 1) {
      out[i] = (i * 37 + 13) & 0xff;
    }
    return out;
  }

  it('matches RFC 4648 vectors and keeps Web 32 KiB-chunked btoa identical to pure-JS fallback', () => {
    const encoder = new TextEncoder();
    const rfcVectors: Array<[string, string]> = [
      ['', ''],
      ['f', 'Zg=='],
      ['fo', 'Zm8='],
      ['foo', 'Zm9v'],
      ['foob', 'Zm9vYg=='],
      ['fooba', 'Zm9vYmE='],
      ['foobar', 'Zm9vYmFy'],
    ];
    for (const [plain, expected] of rfcVectors) {
      const sample = encoder.encode(plain);
      globalThis.btoa = originalBtoa;
      expect(bytesToBase64(sample)).toBe(expected);
      delete (globalThis as { btoa?: typeof globalThis.btoa }).btoa;
      expect(bytesToBase64(sample)).toBe(expected);
    }

    const lengths = [0, 1, 2, 3, 4, 32_767, 32_768, 32_769, 65_537, 100_000];
    for (const len of lengths) {
      const sample = makePatternBytes(len);

      // Pure-JS native fallback path (btoa absent)
      delete (globalThis as { btoa?: typeof globalThis.btoa }).btoa;
      const pureJsResult = bytesToBase64(sample);

      // Web 32 KiB-chunked btoa path
      const btoaSpy = jest.fn((bin: string) => originalBtoa(bin));
      globalThis.btoa = btoaSpy;
      expect(bytesToBase64(sample)).toBe(pureJsResult);
      if (len > 0) {
        expect(btoaSpy).toHaveBeenCalledTimes(1);
      } else {
        expect(btoaSpy).not.toHaveBeenCalled();
      }
    }
  });
});
