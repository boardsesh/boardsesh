import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CLIMB_LOGS } from '../../dev/fixtures/climb-logs';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import VideoLogSheet, { type VideoLogSheetProps } from '../climb-videos/VideoLogSheet';

// "Which log?" for the climber's own videos: the same sheet as on Post, with a way off the log.

const noop = () => {};
const FITTING_LOGS = CLIMB_LOGS.filter(({ angle }) => angle === 40);
type AttemptLogStoryProps = Pick<VideoLogSheetProps, 'logs' | 'list' | 'newAngle' | 'cameFrom'> &
  Pick<StoryRenderControls, 'onReady'> & { about?: 'fitting' | 'mixed' };

function AttemptLogStory({ onReady, about, ...props }: AttemptLogStoryProps) {
  const { t } = useTranslation('video');
  const notes = { fitting: t('log.fitting'), mixed: t('log.mixed') };
  const [visible, setVisible] = useState(true);
  const [chosen, setChosen] = useState<string | null>(null);
  const close = () => setVisible(false);
  return (
    <VideoLogSheet
      {...props}
      note={about && notes[about]}
      chosenUuid={chosen ?? undefined}
      noLog={{ isChosen: chosen === null, onPick: () => setChosen(null) }}
      visible={visible}
      onPick={setChosen}
      onAskAgain={noop}
      onClose={close}
      onFullyDismissed={noop}
      onPresented={onReady}
    />
  );
}

export default {
  title: 'My attempts / Which log',
  stories: {
    fromLog: {
      name: 'Opened from a log',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: ({ onReady }) => (
        <AttemptLogStory
          logs={FITTING_LOGS}
          list="ready"
          newAngle={40}
          cameFrom={FITTING_LOGS[1].uuid}
          about="fitting"
          onReady={onReady}
        />
      ),
    },
    offline: {
      name: 'No signal: the log they came from',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: ({ onReady }) => (
        <AttemptLogStory logs={[]} list="failed" newAngle={40} cameFrom={FITTING_LOGS[1].uuid} onReady={onReady} />
      ),
    },
    mixed: {
      name: 'Videos at two angles',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: ({ onReady }) => (
        <AttemptLogStory logs={[]} list="ready" newAngle={null} about="mixed" onReady={onReady} />
      ),
    },
  },
} satisfies StoryModule;
