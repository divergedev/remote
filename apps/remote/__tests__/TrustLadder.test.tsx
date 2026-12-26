import React from 'react';
import { create } from '@bufbuild/protobuf';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react-native';
import { RunAutoMergeExplanationCard } from '@divergedev/remote-plugin-converge/components/RunAutoMergeExplanationCard';
import { ReadinessCard } from '@divergedev/remote-plugin-converge/components/ReadinessCard';
import {
  GetRunAutoMergeExplanationResponseSchema,
  RepoReadinessItemSchema,
} from '@divergedev/remote-plugin-converge/gen/converge/v1/studio_pb';

function renderWithQuery(node: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{node}</QueryClientProvider>);
}

describe('Trust Ladder & ExplainAutoMerge UI', () => {
  it('renders shadow calibration, demotion alert, and static blocker remediation', async () => {
    const item = create(RepoReadinessItemSchema, {
      repoPath: 'org/service-a',
      team: 'platform',
      dataRegion: 'us',
      currentStage: 'shadow',
      recommendedStage: 'shadow',
      action: 'demote',
      score: 42,
      demotionActive: true,
      promotionEnabled: false,
      demotionReasonCodes: ['codeowners_non_compliant', 'canary_tripped'],
      failingGates: ['codeowners_non_compliant'],
      reasons: [
        {
          code: 'codeowners_non_compliant',
          gate: 'codeowners_compliant',
          message: 'repository is not CODEOWNERS compliant',
        },
      ],
      calibration: {
        windowDays: 30,
        consecutiveDays: 12,
        sampleCount: 25,
        passRate: 0.92,
        flakeRate: 0.04,
        revertRate: 0.0,
        policyViolationCount: 1,
        shadowWouldHaveMergedCount: 19,
        codeownersCompliant: false,
        canaryTripped: true,
      },
    });

    const { getByText, queryByText } = await renderWithQuery(
      <ReadinessCard item={item} />,
    );
    expect(getByText(/Autonomy Readiness · 42\/100/)).toBeTruthy();
    expect(getByText(/19 would have auto-merged/)).toBeTruthy();
    expect(getByText(/Fail-closed demotion active/)).toBeTruthy();
    expect(getByText(/Fix CODEOWNERS/)).toBeTruthy();
    // Promotion/requalify controls stay hidden when promotionEnabled is false.
    expect(queryByText(/Slide to Promote/)).toBeNull();
    expect(queryByText(/Slide to Re-qualify/)).toBeNull();
  });

  it('hides one-click remediation for unknown gate codes', async () => {
    const item = create(RepoReadinessItemSchema, {
      repoPath: 'org/service-b',
      currentStage: 'tier0a',
      recommendedStage: 'tier0b',
      action: 'hold',
      score: 70,
      promotionEnabled: true,
      demotionActive: false,
      failingGates: ['custom_unknown_gate'],
    });
    const { queryByText, getByText } = await renderWithQuery(
      <ReadinessCard item={item} />,
    );
    expect(queryByText(/Fix Blocker/i)).toBeNull();
    expect(queryByText(/Fix CODEOWNERS/)).toBeNull();
    expect(getByText(/Slide to Demote to Shadow/)).toBeTruthy();
  });

  it('renders RunAutoMergeExplanationCard checks with blocked reason and remediation', async () => {
    const explanation = create(GetRunAutoMergeExplanationResponseSchema, {
      workflowId: 'wf-1',
      repoPath: 'org/service-a',
      allowed: false,
      primaryReason: 'protected_path_touched',
      checks: [
        { name: 'policy_enabled', passed: true },
        {
          name: 'protected_paths',
          passed: false,
          reasonCode: 'protected_path_touched',
          remediation: 'Request human review before merge',
        },
      ],
    });

    const { getByText } = await renderWithQuery(
      <RunAutoMergeExplanationCard explanation={explanation} />,
    );
    expect(getByText('BLOCKED')).toBeTruthy();
    expect(getByText(/Primary: protected_path_touched/)).toBeTruthy();
    expect(getByText('PASS')).toBeTruthy();
    expect(getByText('FAIL')).toBeTruthy();
    expect(getByText(/Request human review before merge/)).toBeTruthy();
  });
});
