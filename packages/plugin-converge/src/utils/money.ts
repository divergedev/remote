export function formatUsd(cents: number): string {
  return (cents / 100).toFixed(cents % 100 === 0 ? 0 : 2);
}

/** Parses a positive dollar amount into cents, or returns null. */
export function parseUsdToCents(raw: string): number | null {
  const value = raw.trim();
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(value)) return null;
  const cents = Math.round(Number(value) * 100);
  return cents > 0 ? cents : null;
}
