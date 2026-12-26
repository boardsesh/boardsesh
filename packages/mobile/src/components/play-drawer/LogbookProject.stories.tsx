import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LogbookEntry } from '@boardsesh/board-react';
import { deriveClimbLedger, deriveClimbTimeline } from '@boardsesh/profile-stats';
import { LOG_VIDEOS } from '../../dev/fixtures/log-videos';
import { StoryLogVideos } from '../../dev/stories/StoryLogVideos';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import type { LogVideos } from '../../lib/climb-videos/log-videos';
import type { ManagedSheetHandle } from '../../providers/sheet-presentation-provider';
import { LogbookFullSheetView } from './logbook/LogbookFullSheetView';
import { LogbookNoteSheetView } from './logbook/LogbookNoteSheetView';
import type { ProjectHistory } from './logbook/LogbookProjectHeader';
import { ledgerDayKeys } from './logbook/day-label';
import {
  formatClimbSubtitle,
  formatLogPlace,
  formatLogResult,
  formatNoteQuestion,
  formatNoteStarters,
} from './logbook/log-lines';
import { withVideoDays } from './logbook/full-logbook-items';
import { UNDER_THE_NOTE } from './logbook/use-own-log-videos';
import { isNoteMissing, logStatus, newestLog, noteText } from './logbook/logbook-note';

const noop = () => {};
const COMPLETE: ProjectHistory = { kind: 'complete' };

// A fixed "now", so a capture reads the same on any day.
const DAY_KEYS = ledgerDayKeys(Date.parse('2026-11-23T12:00:00Z'));
const SUBTITLE = formatClimbSubtitle('Slow Burn', 'V7');

let logCount = 0;
function log(day: string, tries: number, overrides: Partial<LogbookEntry> = {}): LogbookEntry {
  logCount += 1;
  return {
    uuid: `story-log-${logCount}`,
    climb_uuid: 'story-climb',
    angle: 40,
    is_mirror: false,
    tries,
    quality: null,
    difficulty: null,
    comment: '',
    climbed_at: `${day}T08:42:00`,
    is_ascent: false,
    status: 'attempt',
    upvotes: 0,
    downvotes: 0,
    commentCount: 0,
    ...overrides,
  };
}
const send = (day: string, tries: number, overrides: Partial<LogbookEntry> = {}) =>
  log(day, tries, { is_ascent: true, status: 'send', quality: 4, difficulty: 23, ...overrides });

const THIRTEEN_DAYS: LogbookEntry[] = [
  log('2026-10-03', 4, { angle: 45 }),
  log('2026-10-06', 3, { angle: 45 }),
  log('2026-10-10', 4, { angle: 45 }),
  log('2026-10-13', 2, { angle: 45, comment: 'Too reachy at 45. Try 40 next.' }),
  log('2026-10-17', 3),
  log('2026-10-20', 4),
  log('2026-10-24', 2),
  log('2026-10-29', 3, { comment: 'Dropped the last move' }),
  log('2026-11-02', 4),
  log('2026-11-05', 3),
  log('2026-11-09', 2),
  log('2026-11-12', 3, { comment: 'Linked to the sidepull. Rest longer between tries.', difficulty: 24 }),
  log('2026-11-17', 2),
];
const LONG_SENT = [...THIRTEEN_DAYS, send('2026-11-21', 2)];
const ONE_DAY = [
  send('2026-11-22', 3, { climbed_at: '2026-11-22T09:20:00' }),
  log('2026-11-22', 4, { climbed_at: '2026-11-22T08:40:00' }),
];
const FLASH = [send('2026-11-23', 1, { status: 'flash', quality: 5, difficulty: 20 })];
const TWO_ANGLES = [
  log('2026-11-10', 5, { angle: 50 }),
  log('2026-11-14', 3, { angle: 50, comment: 'Left foot cuts every time. Heel the arete?' }),
  send('2026-11-18', 2, { climbed_at: '2026-11-18T09:30:00' }),
  log('2026-11-18', 6, { angle: 50 }),
  send('2026-11-22', 1),
];
const VIDEOS_BY_LOG = new Map([
  [TWO_ANGLES[4].uuid, LOG_VIDEOS.one],
  [TWO_ANGLES[2].uuid, LOG_VIDEOS.mixed],
  [TWO_ANGLES[1].uuid, LOG_VIDEOS.privatePile],
]);
const TWO_FLASHES = [
  send('2024-12-09', 1, { status: 'flash', quality: 5, difficulty: 20, climbed_at: '2024-12-09T02:11:00' }),
  send('2025-08-02', 1, { status: 'flash', quality: 5, difficulty: 18, angle: 25, climbed_at: '2025-08-02T08:08:00' }),
];
const FORTY_DAYS = Array.from({ length: 40 }, (_, index) => {
  const day = new Date(Date.UTC(2026, 6, 1 + index * 3)).toISOString().slice(0, 10);
  const angle = index % 9 < 6 ? 40 : 45;
  return log(day, 1 + ((index * 5) % 8), {
    angle,
    comment: index % 7 === 3 ? 'Closer. Hips in on the undercling.' : '',
  });
});
const MIRROR = [
  send('2026-11-07', 4, { comment: 'Easier with the right hip in.' }),
  log('2026-11-14', 3, { is_mirror: true }),
  send('2026-11-21', 2, { is_mirror: true, quality: 3 }),
];
// A one-try send has no dot, so its note shows on the tick itself.
const NOTED_REPEATS = [
  log('2026-11-05', 4),
  send('2026-11-10', 3, { comment: 'Swing into the pinch.' }),
  send('2026-11-14', 1),
  send('2026-11-21', 1, { comment: 'Felt easy with a rest.' }),
];

type ProjectProps = StoryRenderControls & {
  logs: readonly LogbookEntry[];
  mirror?: boolean;
  history?: ProjectHistory;
  /** Opens the composer over the list as soon as the list is up. */
  writing?: boolean;
  videosByLog?: ReadonlyMap<string, LogVideos>;
};

/** The sheet with the container's own rules, minus the account behind it. */
function Project({ onReady, logs, mirror = false, history = COMPLETE, writing = false, videosByLog }: ProjectProps) {
  const { t } = useTranslation('session');
  const sheetRef = useRef<ManagedSheetHandle>(null);
  const [visible, setVisible] = useState(true);
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [composing, setComposing] = useState<LogbookEntry | null>(null);
  const [parentSheetId, setParentSheetId] = useState<string>();
  const [text, setText] = useState('');
  const ledger = useMemo(() => deriveClimbLedger(logs, { currentAngle: 40, statusOf: logStatus }), [logs]);
  const timeline = useMemo(
    () => deriveClimbTimeline(ledger, { statusOf: logStatus, hasNote: (entry) => noteText(entry) !== null }),
    [ledger],
  );
  const newest = newestLog(ledger)?.entry ?? null;
  const openDays = useCallback(
    (dayKeys: readonly string[]) => setOpened((current) => new Set([...current, ...dayKeys])),
    [],
  );
  const write = useCallback((entry: LogbookEntry) => {
    setParentSheetId(sheetRef.current?.sheetId);
    setText(entry.comment);
    setComposing(entry);
  }, []);
  const renderVideos = useCallback(
    ({ uuid }: LogbookEntry) => {
      const videos = videosByLog?.get(uuid);
      return videos ? <StoryLogVideos videos={videos} style={UNDER_THE_NOTE} /> : null;
    },
    [videosByLog],
  );
  const openedDays = useMemo(
    () => withVideoDays(timeline.days, opened, ({ uuid }) => videosByLog?.has(uuid) === true),
    [timeline, opened, videosByLog],
  );
  const closeNote = useCallback(() => setComposing(null), []);
  return (
    <LogbookFullSheetView
      ref={sheetRef}
      visible={visible}
      subtitle={SUBTITLE}
      timeline={timeline}
      angles={ledger.angles}
      boardAngle={40}
      boardName="tension"
      showMirrorTag={mirror}
      history={history}
      promptUuid={newest && isNoteMissing(newest) ? newest.uuid : null}
      openedDays={openedDays}
      dayKeys={DAY_KEYS}
      onOpenDays={openDays}
      onWriteNote={write}
      onNotePromptSeen={noop}
      renderVideos={renderVideos}
      onClose={() => setVisible(false)}
      onPresented={() => {
        if (writing && newest) {
          write(newest);
        } else {
          onReady();
        }
      }}
    >
      {parentSheetId !== undefined && newest ? (
        <LogbookNoteSheetView
          visible={composing !== null}
          presenterGroup={`logbook-note:${parentSheetId}`}
          parentSheetId={parentSheetId}
          subtitle={SUBTITLE}
          status={logStatus(composing ?? newest)}
          result={formatLogResult(composing ?? newest, t)}
          place={formatLogPlace(composing ?? newest, DAY_KEYS, t)}
          question={formatNoteQuestion(logStatus(composing ?? newest), t)}
          text={text}
          onChangeText={setText}
          audience={t('mobile.logbook.note.audiencePublic')}
          starters={formatNoteStarters('V7', t)}
          onInsertStarter={setText}
          canSave={text.length > 0}
          saving={false}
          error={null}
          onSave={closeNote}
          onCancel={closeNote}
          onDisplaced={closeNote}
          enablePanDownToClose
          onPresented={onReady}
        />
      ) : null}
    </LogbookFullSheetView>
  );
}

function projectStory(
  name: string,
  props: Omit<ProjectProps, keyof StoryRenderControls>,
): StoryModule['stories'][string] {
  return {
    name,
    layout: 'fullscreen',
    readiness: 'explicit',
    render: (controls) => <Project {...controls} {...props} />,
  };
}

const stories: StoryModule = {
  title: 'Play drawer / Full logbook',
  stories: {
    longSent: projectStory('A long project, sent', { logs: LONG_SENT }),
    longNotSent: projectStory('A long project, not sent', { logs: THIRTEEN_DAYS }),
    videos: projectStory('Logs with videos', { logs: TWO_ANGLES, videosByLog: VIDEOS_BY_LOG }),
    oneDay: projectStory('One day, two logs', { logs: ONE_DAY }),
    flash: projectStory('A flash', { logs: FLASH }),
    twoAngles: projectStory('Sent at one angle, tried at another', { logs: TWO_ANGLES }),
    twoFlashes: projectStory('Two flashes, one at each angle', { logs: TWO_FLASHES, mirror: true }),
    fortyDays: projectStory('Forty days: the chart keeps the newest', { logs: FORTY_DAYS }),
    mirror: projectStory('A board that mirrors', { logs: MIRROR, mirror: true }),
    notedRepeats: projectStory('One-try sends, with and without a note', { logs: NOTED_REPEATS }),
    offline: projectStory('Older logs that need signal', {
      logs: TWO_ANGLES,
      history: { kind: 'missing', offline: true, onRetry: noop },
    }),
    loading: projectStory('The newest logs, while the rest load', { logs: TWO_ANGLES, history: { kind: 'loading' } }),
    composer: projectStory('The note composer over the list', { logs: LONG_SENT, writing: true }),
  },
};
export default stories;
