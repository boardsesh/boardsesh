import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LogbookEntry } from '@boardsesh/board-react';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { CollapsibleSection } from '../CollapsibleSection';
import { LogbookNewestLog, type NewestLogNote } from './logbook/LogbookNewestLog';
import { LogbookNoteSheetView } from './logbook/LogbookNoteSheetView';
import { LogbookUntried } from './logbook/LogbookUntried';
import { ledgerDayKeys } from './logbook/day-label';
import { formatLogPlace, formatLogResult, formatNoteQuestion } from './logbook/log-lines';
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

/** The card as the player draws it, open, with one log on top. */
function LogCard({ entry, count, story = null }: { entry: LogbookEntry; count: number; story?: string | null }) {
  const { t } = useTranslation('session');
  const status = logStatus(entry);
  const written = noteText(entry);
  const note: NewestLogNote =
    written === null
      ? { kind: 'gap', question: formatNoteQuestion(status, t), onPress: noop }
      : { kind: 'note', text: written, onPress: noop };
  return (
    <CollapsibleSection title={t('mobile.logbook.title')} defaultExpanded>
      <LogbookNewestLog
        climberName="Robin Kay"
        avatarUrl={null}
        status={status}
        result={formatLogResult(entry, t)}
        place={formatLogPlace(entry, DAY_KEYS, t)}
        story={story}
        note={note}
        seeAll={count > 1 ? { label: t('mobile.logbook.seeAllLogs', { count }), onPress: noop } : null}
      />
    </CollapsibleSection>
  );
}

function TryAfterSend() {
  const { t } = useTranslation('session');
  const when = t('mobile.logbook.whenYesterday');
  return <LogCard entry={TRY} count={6} story={t('mobile.logbook.verdictSend', { angle: 40, when })} />;
}

function UntriedCard() {
  const { t } = useTranslation('session');
  return (
    <CollapsibleSection title={t('mobile.logbook.title')} defaultExpanded>
      <LogbookUntried onLogTry={noop} />
    </CollapsibleSection>
  );
}

function ComposerStory({ onReady, failed = false }: StoryRenderControls & { failed?: boolean }) {
  const { t } = useTranslation('session');
  const [visible, setVisible] = useState(true);
  const [text, setText] = useState('Left heel on before the big move');
  const close = useCallback(() => setVisible(false), []);
  const grade = 'V5';
  return (
    <LogbookNoteSheetView
      visible={visible}
      subtitle={`Guessing Games · ${grade}`}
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
    sendGap: { name: 'A send with no note', render: () => <LogCard entry={SEND} count={4} /> },
    flashGap: { name: 'A flash with no note', render: () => <LogCard entry={FLASH} count={1} /> },
    tryGap: { name: 'A try with no note', render: () => <LogCard entry={TRY} count={2} /> },
    withNote: { name: 'A log with a note', render: () => <LogCard entry={SEND_WITH_NOTE} count={4} /> },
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
  },
};
export default stories;
