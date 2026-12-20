import type { BulkValidationInput, BulkValidationRequest } from '../offline-bulk-validation';

function automaticTrigger(index: number) {
  return index % 2 === 0 ? ('auto-download-all' as const) : ('adopt-auto' as const);
}

export function fixture(): BulkValidationInput {
  const releases = (['ios', 'android'] as const).map((platform) => ({
    id: `${platform}-candidate`,
    platform,
    nativeVersion: 'test-only',
    nativeBuild: 'fixture',
    runtimeVersion: `${platform}-fixture-runtime`,
    bundle: { kind: 'ota' as const, id: `${platform}-fixture-bundle` },
  }));
  const requests: BulkValidationRequest[] = releases.flatMap((release) =>
    (['automatic', 'deliberate'] as const).flatMap((cohort) =>
      Array.from({ length: 299 }, (_, index) => ({
        requestId: `${release.platform}-${cohort}-${index}`,
        batchId: `${release.platform}-${cohort}-batch-${index}`,
        personKey: `${release.platform}-${cohort}-person-${index}`,
        releaseId: release.id,
        requestedScopeCount: 1,
        scopeKey: index === 0 ? 'kilter:1:5' : 'tension:1:1',
        boardType: index === 0 ? 'kilter' : 'tension',
        trigger: cohort === 'deliberate' ? ('download-all' as const) : automaticTrigger(index),
        requestedAt: '2027-01-02T00:00:00Z',
        startedAt: '2027-01-02T00:01:00Z',
        startedReleaseId: release.id,
        completedAt: '2027-01-02T00:02:00Z',
        completedReleaseId: release.id,
        outcome: 'completed' as const,
        restartCount: 0,
      })),
    ),
  );
  for (const platform of ['ios', 'android']) {
    const first = requests.find((request) => request.requestId === `${platform}-automatic-0`);
    if (!first) {
      throw new Error('Fixture missing first request');
    }
    first.requestedScopeCount = 2;
    requests.push({
      ...first,
      requestId: `${first.requestId}-second-scope`,
      scopeKey: 'tension:2:1',
      boardType: 'tension',
    });
  }
  return {
    schemaVersion: 1,
    evidenceType: 'production',
    studyId: 'unit-test-only',
    preregisteredAt: '2026-12-31T00:00:00Z',
    enrollmentStart: '2027-01-01T00:00:00Z',
    enrollmentEnd: '2027-01-03T00:00:00Z',
    observedThrough: '2027-01-10T00:00:00Z',
    releases,
    sourceFiltersVerified: true,
    consentDeliveryCoverageDocumented: true,
    queryEvidence: ['fixture://exact-query-and-rows'],
    requests,
    devices: releases.flatMap((release) =>
      (['auto-download-all', 'adopt-auto', 'download-all'] as const).map((trigger) => ({
        batchId: `${release.platform}-device-${trigger}`,
        releaseId: release.id,
        trigger,
        requestedScopeCount: 2,
        completedScopeCount: 2,
        offlineAvailableAfterRelaunch: true,
        heavyKilter: true,
        foreground: true,
        background: true,
        relaunch: true,
        cellular: true,
        freshDownload: true,
        cellularBytes: 200 * 1024 ** 2,
        retainedBytes: 1024 ** 3,
        peakBytes: 2 * 1024 ** 3,
        peakSampleIntervalMs: 100,
        peakCoverage: 'complete' as const,
        includesAllStorage: true,
        includesRetries: true,
        evidence: ['fixture://device-capture'],
      })),
    ),
    dependencies: [7985, 7986, 7987, 7988, 6689, 6707, 4310, 4394].map((issue) => ({
      issue,
      disposition: 'cleared' as const,
      evidence: [`fixture://disposition-${issue}`],
    })),
  };
}
