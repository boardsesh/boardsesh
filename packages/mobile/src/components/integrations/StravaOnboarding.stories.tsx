import { useCallback, useRef, useState } from 'react';
import { StyleSheet } from 'react-native';
import type { SessionCardFormat } from '@boardsesh/shared-schema';
import { SessionSummaryStory } from '../../dev/fixtures/session-summary';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { spacing } from '../../theme/tokens';
import { STORY_SUMMARY } from '../session/workout/workout-story-fixtures';
import { SessionShareCardSheetView, type SessionShareCardSheetMode } from './SessionShareCardSheetView';
import { StravaOnboardingCard, type StravaOnboardingPhase } from './StravaOnboardingCard';
import type { SessionUploadStatus } from './SessionShareCardSheetView';

// A real session card render (docs/images/strava/session-card-example.png).
const SESSION_CARD = require('../../dev/fixtures/strava-session-card.png') as number;

const SUMMARY = { ...STORY_SUMMARY, sessionId: 'story-summary-strava' };
const noop = () => {};

function CardInSummary({
  controls,
  phase,
  remainingSlots = 7,
  uploadStatus,
}: {
  controls: StoryRenderControls;
  phase: StravaOnboardingPhase;
  remainingSlots?: number | null;
  uploadStatus?: SessionUploadStatus;
}) {
  return (
    <SessionSummaryStory
      {...controls}
      summary={SUMMARY}
      offlineNudge={
        <StravaOnboardingCard
          phase={phase}
          remainingSlots={remainingSlots}
          uploadStatus={uploadStatus}
          onConnect={noop}
          onNotNow={noop}
          onNever={noop}
          onAcknowledgeFull={noop}
          onOpenCard={noop}
          style={styles.card}
        />
      }
    />
  );
}

/** Ready once the summary behind, the sheet and the card image have all painted. */
function useAllReady(count: number, onReady: () => void) {
  const seen = useRef(new Set<string>());
  return useCallback(
    (part: string) => {
      seen.current.add(part);
      if (seen.current.size === count) {
        onReady();
      }
    },
    [count, onReady],
  );
}

function CardSheetOverSummary({ controls, mode }: { controls: StoryRenderControls; mode: SessionShareCardSheetMode }) {
  const [format, setFormat] = useState<SessionCardFormat>('SQUARE');
  const [autoSync, setAutoSync] = useState(true);
  const [visible, setVisible] = useState(true);
  const report = useAllReady(3, controls.onReady);
  const summaryReady = useCallback(() => report('summary'), [report]);
  const sheetReady = useCallback(() => report('sheet'), [report]);
  const imageReady = useCallback(() => report('image'), [report]);
  return (
    <>
      <SessionSummaryStory
        onReady={summaryReady}
        onError={controls.onError}
        summary={SUMMARY}
        offlineNudge={
          mode === 'justConnected' ? (
            <StravaOnboardingCard
              phase="connected"
              remainingSlots={null}
              uploadStatus="uploading"
              onConnect={noop}
              onNotNow={noop}
              onNever={noop}
              onAcknowledgeFull={noop}
              onOpenCard={() => setVisible(true)}
              style={styles.card}
            />
          ) : undefined
        }
      />
      <SessionShareCardSheetView
        visible={visible}
        onClose={() => setVisible(false)}
        mode={mode}
        format={format}
        onFormatChange={setFormat}
        image={format === 'SQUARE' ? SESSION_CARD : null}
        pending={false}
        errorMessage={null}
        disabled={false}
        saving={false}
        onSave={noop}
        justConnected={
          mode === 'justConnected'
            ? {
                accountName: 'Test Climber',
                autoSyncEnabled: autoSync,
                autoSyncDisabled: false,
                onAutoSyncChange: setAutoSync,
                uploadStatus: 'uploading',
              }
            : undefined
        }
        onImageLoad={imageReady}
        onPresented={sheetReady}
      />
    </>
  );
}

const stories: StoryModule = {
  title: 'Integrations / Strava onboarding',
  stories: {
    offer: {
      name: 'Offer on the summary, 7 spots left',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <CardInSummary controls={controls} phase="offer" />,
    },
    offerNoSpots: {
      name: 'Offer with plenty of spots (no spots line)',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <CardInSummary controls={controls} phase="offer" remainingSlots={null} />,
    },
    connecting: {
      name: 'Connecting: Strava login open',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <CardInSummary controls={controls} phase="connecting" />,
    },
    error: {
      name: 'Connect failed',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <CardInSummary controls={controls} phase="error" />,
    },
    full: {
      name: 'Spots filled during the login',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <CardInSummary controls={controls} phase="full" />,
    },
    connected: {
      name: 'Connected: one-line status after the sheet closes',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <CardInSummary controls={controls} phase="connected" uploadStatus="done" />,
    },
    youreSet: {
      name: 'You’re set: the sheet straight after connecting',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <CardSheetOverSummary controls={controls} mode="justConnected" />,
    },
    cardSheet: {
      name: 'Preview session card: the 3 steps for every climber',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <CardSheetOverSummary controls={controls} mode="preview" />,
    },
  },
};
export default stories;

const styles = StyleSheet.create({ card: { marginBottom: spacing[4] } });
