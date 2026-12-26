import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LogbookEntry } from '@boardsesh/board-react';
import { LOG_VIDEOS } from '../../dev/fixtures/log-videos';
import { StoryLogVideos } from '../../dev/stories/StoryLogVideos';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import type { LogVideos } from '../../lib/climb-videos/log-videos';
import { CollapsibleSection } from '../CollapsibleSection';
import { LogbookNewestLog, type NewestLogNote } from './logbook/LogbookNewestLog';
import { LogbookNoteSheetView } from './logbook/LogbookNoteSheetView';
import { LogbookUntried } from './logbook/LogbookUntried';
import { ledgerDayKeys } from './logbook/day-label';
import {
  formatLogHeadline,
  formatLogPlace,
  formatLogResult,
  formatNoteQuestion,
  formatClimbSubtitle,
} from './logbook/log-lines';
import { insertStarter, logStatus, noteText } from './logbook/logbook-note';

const noop = () => {};

// A fixed "now", so a capture reads the same on any day.
const DAY_KEYS = ledgerDayKeys(Date.parse('2026-11-02T12:00:00Z'));

function storyEntry(overrides: Partial<LogbookEntry>): LogbookEntry {
  return {
    uuid: 'story-log',
    climb_uuid: 'story-climb',
    angle: 40,
    is_mirror: false,
    tries: 1,
    quality: null,
    difficulty: null,
    comment: '',
    climbed_at: '2026-10-29T18:00:00',
    is_ascent: true,
    status: 'send',
    upvotes: 0,
    downvotes: 0,
    commentCount: 0,
    ...overrides,
  };
}

const SEND = storyEntry({ tries: 3 });
const FLASH = storyEntry({ status: 'flash', climbed_at: '2026-11-02T10:00:00' });
const TRY = storyEntry({ status: 'attempt', is_ascent: false, tries: 5, climbed_at: '2026-11-01T18:00:00' });
const SEND_WITH_NOTE = storyEntry({ tries: 3, comment: 'Left heel on before the big move, then it is over.' });

// 45 characters: long enough to cut on any phone.
const LONG_NAME = 'The Unreasonably Long Name of a Short Problem';

type LogCardProps = {
  entry: LogbookEntry;
  count: number;
  sends?: number;
  tries?: number;
  story?: string | null;
  likes?: number;
  replies?: number;
  videos?: LogVideos;
};

const ONE_LOG = storyEntry({
  comment:
    'Left heel on before the big move, then it is over. Right hand wants the back of the pinch, not the front. ' +
    'Breathe at the rail. Do not match, bump straight to the lip and swing the feet out wide before the top.',
});

/** The card as the player draws it, open, with one log on top. */
function LogCard({ entry, count, sends = 1, tries = 0, story = null, likes = 0, replies = 0, videos }: LogCardProps) {
  const { t } = useTranslation('session');
  const counts = [
    sends > 0 ? t('mobile.logbook.sendCount', { count: sends }) : null,
    tries > 0 ? t('mobile.logbook.attemptCount', { count: tries }) : null,
  ];
  const summary = ['40°', ...counts.filter((part) => part !== null)].join(' · ');
  const socialLabel = [
    likes > 0 ? t('mobile.climberLogs.likeCount', { count: likes }) : null,
    replies > 0 ? t('mobile.climberLogs.replyCount', { count: replies }) : null,
  ]
    .filter((part) => part !== null)
    .join(' · ');
  const status = logStatus(entry);
  const written = noteText(entry);
  const note: NewestLogNote =
    written === null
      ? { kind: 'gap', question: formatNoteQuestion(status, t), onPress: noop }
      : { kind: 'note', text: written, onPress: noop };
  return (
    <CollapsibleSection title={t('mobile.logbook.title')} summary={summary} keepSummaryWhenExpanded defaultExpanded>
      <LogbookNewestLog
        climberName="Robin Kay"
        avatarUrl={null}
        status={status}
        result={formatLogHeadline(entry, story, t)}
        place={formatLogPlace(entry, DAY_KEYS, t)}
        story={story}
        note={note}
        videos={videos ? <StoryLogVideos videos={videos} /> : null}
        social={
          socialLabel
            ? {
                label: socialLabel,
                accessibilityLabel: t('mobile.climberLogs.thread.openOwnA11y', { summary: socialLabel }),
                onPress: noop,
              }
            : null
        }
        seeAll={{
          label: count === 1 ? t('mobile.logbook.seeYourLog') : t('mobile.logbook.seeAllLogs', { count }),
          onPress: noop,
        }}
      />
    </CollapsibleSection>
  );
}

function TryAfterSend() {
  const { t } = useTranslation('session');
  const when = t('mobile.logbook.whenYesterday');
  return <LogCard entry={TRY} count={6} tries={5} story={t('mobile.logbook.verdictSend', { angle: 40, when })} />;
}

function UntriedCard() {
  const { t } = useTranslation('session');
  return (
    <CollapsibleSection
      title={t('mobile.logbook.title')}
      summary={t('mobile.logbook.summaryAnglePrefix', { angle: 40, body: t('mobile.logbook.summaryUntried') })}
      keepSummaryWhenExpanded
      defaultExpanded
    >
      <LogbookUntried onLogTry={noop} />
    </CollapsibleSection>
  );
}

type ComposerStoryProps = StoryRenderControls & { failed?: boolean; climbName?: string };

function ComposerStory({ onReady, failed = false, climbName = 'Guessing Games' }: ComposerStoryProps) {
  const { t } = useTranslation('session');
  const [visible, setVisible] = useState(true);
  const [text, setText] = useState('Left heel on before the big move');
  const close = useCallback(() => setVisible(false), []);
  const grade = 'V5';
  return (
    <LogbookNoteSheetView
      visible={visible}
      subtitle={formatClimbSubtitle(climbName, grade)}
      status="send"
      result={formatLogResult(SEND, t)}
      place={formatLogPlace(SEND, DAY_KEYS, t)}
      question={formatNoteQuestion('send', t)}
      text={text}
      onChangeText={setText}
      audience={t('mobile.logbook.note.audiencePublic')}
      starters={[
        { id: 'crux', text: t('mobile.logbook.note.starterCrux') },
        { id: 'reachy', text: t('mobile.logbook.note.starterReachy') },
        { id: 'soft', text: t('mobile.logbook.note.starterSoft', { grade }) },
        { id: 'nextTime', text: t('mobile.logbook.note.starterNextTime') },
      ]}
      onInsertStarter={(starter) => setText((current) => insertStarter(current, starter))}
      canSave={text.trim().length > 0}
      saving={false}
      error={failed ? t('mobile.logbook.note.saveFailed') : null}
      onSave={close}
      onCancel={close}
      onDisplaced={close}
      enablePanDownToClose={false}
      onPresented={onReady}
    />
  );
}

const stories: StoryModule = {
  title: 'Play drawer / Logbook note',
  stories: {
    sendGap: { name: 'A send with no note', render: () => <LogCard entry={SEND} count={4} sends={2} tries={2} /> },
    flashGap: { name: 'A flash with no note', render: () => <LogCard entry={FLASH} count={1} /> },
    tryGap: { name: 'A try with no note', render: () => <LogCard entry={TRY} count={2} sends={0} tries={8} /> },
    withNote: {
      name: 'A log with a note',
      render: () => <LogCard entry={SEND_WITH_NOTE} count={4} sends={2} tries={2} />,
    },
    videos: {
      name: 'A log with a posted video and saved attempts',
      render: () => (
        <LogCard entry={SEND_WITH_NOTE} count={4} sends={2} tries={2} likes={3} replies={1} videos={LOG_VIDEOS.mixed} />
      ),
    },
    withLikes: {
      name: 'A log other climbers have liked and replied to',
      render: () => <LogCard entry={SEND_WITH_NOTE} count={4} sends={2} tries={2} likes={3} replies={1} />,
    },
    oneLog: { name: 'One log, with a long note', render: () => <LogCard entry={ONE_LOG} count={1} /> },
    untried: { name: 'Never tried', render: () => <UntriedCard /> },
    tryAfterSend: { name: 'A try on top of an older send', render: () => <TryAfterSend /> },
    composer: {
      name: 'The composer',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <ComposerStory {...controls} />,
    },
    composerFailed: {
      name: 'The composer after a failed save',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <ComposerStory {...controls} failed />,
    },
    longName: {
      name: 'The composer on a climb with a long name',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <ComposerStory {...controls} climbName={LONG_NAME} />,
    },
  },
};
export default stories;
