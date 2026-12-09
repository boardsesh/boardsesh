import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { sprayWallDetectionFinished } from '@boardsesh/analytics';
import { useSprayDetection } from '../../lib/spray/use-spray-detection';
import { trackSprayEvent } from '../../lib/spray/spray-telemetry';
import { Text } from '../Text';
import { Button } from '../Button';
import { ActivityIndicator } from '../ActivityIndicator';
import { SprayScanPhoto } from './SprayScanPhoto';
import type { SprayHoldCandidate } from '../outline-editor/spray-hold-editor-types';

/** How long a scan runs before the card admits it is taking a while. */
const SLOW_SCAN_MS = 8000;

export function SprayDetectionStep({
  wallUuid,
  versionId,
  photo,
  onComplete,
  onManual,
}: {
  wallUuid: string;
  versionId: string;
  /**
   * The photo on this phone, when there is one. With it the step is the
   * full-screen scan (`SprayScanPhoto`); without it (the reset flow, or a run
   * resumed on a phone that never had the file) it stays the plain spinner.
   */
  photo?: { uri: string; width: number; height: number } | null;
  /** Every find carries its run id and its index in the run's full list. */
  onComplete: (candidates: SprayHoldCandidate[]) => void;
  onManual?: () => void;
}) {
  const { t } = useTranslation('boards');
  const { query, retry, offline, pushReady } = useSprayDetection(wallUuid, versionId);
  const delivered = useRef<string | null>(null);
  const detection = query.data;
  useEffect(() => {
    if (detection?.status !== 'done' || !detection.result || delivered.current === detection.id) {
      return;
    }
    delivered.current = detection.id;
    trackSprayEvent(
      sprayWallDetectionFinished({
        outcome: 'ok',
        candidateCount: detection.result.candidates.length,
        durationMs: Date.parse(detection.finishedAt ?? detection.createdAt) - Date.parse(detection.createdAt),
      }),
    );
    // Stamped HERE, at the one place the run's id and its full list are both in
    // hand: the seed later drops finds below the maybe floor, so a position
    // counted any later would point the training review at the wrong find.
    const detectionId = detection.id;
    onComplete(detection.result.candidates.map((candidate, index) => ({ ...candidate, detectionId, index })));
  }, [detection, onComplete]);

  const failed = detection?.status === 'failed' || detection?.status === 'cancelled';
  const unreachable = offline || query.isError || retry.isError;
  const running = detection?.status === 'running';
  // The full-screen scan is the add-a-wall flow's alone, with its own short
  // lines. The spinner below is also the reset flow's, and keeps the wording
  // that says what is being waited on.
  const resolveMessage = () => {
    if (unreachable) {
      return t('sprayDetection.connection');
    }
    if (failed) {
      return t('sprayDetection.failed');
    }
    if (!running && detection?.retryAt) {
      return t('sprayDetection.retrying');
    }
    if (!running && detection?.queuePosition != null) {
      return t('sprayDetection.queuePosition', {
        position: detection.queuePosition,
      });
    }
    if (photo) {
      if (running) {
        return t('sprayWizard.scan.running');
      }
      return t('sprayWizard.scan.queued');
    }
    if (running) {
      return t('sprayDetection.running');
    }
    return t('sprayDetection.queued');
  };
  const message = resolveMessage();

  // Restarted by every retry, so a second attempt gets its own eight seconds.
  const [slowEpoch, setSlowEpoch] = useState(0);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    const timer = setTimeout(() => setSlow(true), SLOW_SCAN_MS);
    return () => clearTimeout(timer);
  }, [slowEpoch]);

  const retryMutate = retry.mutate;
  const handleRetry = useCallback(() => {
    setSlowEpoch((epoch) => epoch + 1);
    retryMutate();
  }, [retryMutate]);

  if (photo) {
    const stopped = failed || unreachable;
    return (
      <SprayScanPhoto
        photo={photo}
        message={message}
        detail={slow && !stopped ? t('sprayWizard.scan.slow') : null}
        resumeHint={
          pushReady
            ? `${t('sprayWizard.scan.resumeHint')} ${t('sprayDetection.notifyHint')}`
            : t('sprayWizard.scan.resumeHint')
        }
        failed={stopped}
        retry={{ label: t('sprayDetection.retry'), onPress: handleRetry, disabled: retry.isPending }}
        manual={onManual ? { label: t('sprayDetection.manual'), onPress: onManual } : undefined}
      />
    );
  }

  return (
    <>
      <Text variant="title3">{t('sprayWizard.detect.title')}</Text>
      {!failed && !query.isError ? <ActivityIndicator /> : null}
      <Text>{message}</Text>
      <Text>{t('sprayDetection.resumeHint')}</Text>
      {pushReady ? <Text>{t('sprayDetection.notifyHint')}</Text> : null}
      {failed || unreachable ? (
        <Button title={t('sprayDetection.retry')} disabled={retry.isPending} onPress={handleRetry} />
      ) : null}
      {onManual ? <Button title={t('sprayDetection.manual')} variant="text" onPress={onManual} /> : null}
    </>
  );
}
