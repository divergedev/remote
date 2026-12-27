import { sanitizeDisplayText, sha256Hex } from '@divergedev/remote-core';

/**
 * Computes the canonical cross-SDK SHA-256 hex digest for a mutate action:
 *   sha256("v1alpha1\0" + actionId + "\0" + cleanTitle + "\0" + cleanSummary + "\0" + sortedKV(params))
 * where sortedKV emits "k=v\0" sorted lexicographically by UTF-8 key bytes.
 *
 * Golden vector:
 *   computeDisplayedConfirmHash("freeze_budget", "Freeze task budget?", "Halts further spend for run wf-1.", { b: "2", a: "1" })
 *   === "ffb2bfebb3b5f79b2f800be1de5293e93c9dfa2185aea67f0233319ee64c249e"
 */
export function computeDisplayedConfirmHash(
  actionId: string,
  confirmTitle: string,
  confirmSummary: string,
  params?: Record<string, string>,
): string {
  const cleanTitle = sanitizeDisplayText(confirmTitle);
  const cleanSummary = sanitizeDisplayText(confirmSummary);

  const encoder = new TextEncoder();
  let canonical = `v1alpha1\0${actionId}\0${cleanTitle}\0${cleanSummary}\0`;
  if (params) {
    const keys = Object.keys(params).sort((a, b) => {
      const ba = encoder.encode(a);
      const bb = encoder.encode(b);
      const len = Math.min(ba.length, bb.length);
      for (let i = 0; i < len; i += 1) {
        if (ba[i] !== bb[i]) {
          return ba[i] - bb[i];
        }
      }
      return ba.length - bb.length;
    });
    for (const k of keys) {
      canonical += `${k}=${params[k]}\0`;
    }
  }
  return sha256Hex(canonical);
}
