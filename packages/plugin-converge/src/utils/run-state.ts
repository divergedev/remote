const LABELS: Record<string, string> = {
  INIT: 'Starting',
  QUEUED: 'Queued',
  PLAN_REVIEW: 'Plan needs review',
  BUILDING: 'Agent working',
  RUNNING: 'Agent working',
  VERIFYING: 'Checking CI',
  DRAFT: 'Draft change open',
  PUBLISHING: 'Opening change',
  PUBLISHED: 'Change open',
  WAITING_APPROVAL: 'Needs approval',
  PAUSED: 'Paused',
  MERGING: 'Merging',
  MERGED: 'Merged',
  ESCALATED: 'Needs help',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
};

export type RunTone = 'ok' | 'warn' | 'danger' | 'neutral';

export function runStateLabel(state: string): string {
  return LABELS[state] ?? (state || 'Unknown');
}

export function runStateTone(state: string): RunTone {
  switch (state) {
    case 'MERGED':
      return 'ok';
    case 'FAILED':
    case 'ESCALATED':
      return 'danger';
    case 'WAITING_APPROVAL':
    case 'PLAN_REVIEW':
    case 'PAUSED':
      return 'warn';
    default:
      return 'neutral';
  }
}
