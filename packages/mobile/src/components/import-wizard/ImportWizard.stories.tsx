import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import type { TaskRecord } from '@boardsesh/long-tasks';
import { STORY_BOARD, STORY_CLIMBS } from '../../dev/fixtures/climbs';
import { IMPORT_CLIMBS, importedClimb, importedVideo, importRun } from '../../dev/fixtures/import-run';
import { StoryClimbThumbnail } from '../../dev/stories/StoryClimbRow';
import { StoryFootage } from '../../dev/stories/StoryFootage';
import { onStage, type Scene } from '../../dev/stories/import-stage';
import type { StoryModule } from '../../dev/stories/types';
import { phasesOf, type ImportRun, type PipelineQuestion } from '../../lib/attempts/import-pipeline/state';
import { runItems } from '../../lib/attempts/import-wizard/run-items';
import { importRunFacts, type RunSurroundings } from '../../lib/long-tasks/adapters/import-run-record';
import { borderRadius } from '../../theme/tokens';
import { AttemptStill } from '../attempts/AttemptStill';
import { ClimbHeadingView } from '../attempts/ClimbHeading';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { TaskPageView } from '../task-progress/TaskPageView';
import type { ListedAnswer } from './AnswerList';
import { CheckView, type CheckChoice } from './CheckView';
import { ClimbAnswerRowView } from './ClimbAnswerRow';
import { PickIntroView } from './PickIntro';
import { RunGrid } from './RunGrid';
import { ReplayFinish } from './ReplayFinish';
import { useAskRemove } from './use-remove-video';
import { useAskRunQuestion } from '../attempts/use-run-questions';
import { VideoStrip } from './VideoStrip';
import { useHoldUp, WorkingView } from './WorkingStep';

// Every state of the import, on the real views. A spray wall photo stands in for each video.

const noop = () => {};
const VIOLET = '#9784FF';

const around: RunSurroundings = {
  phases: phasesOf(true),
  inTheAir: 0,
  scan: null,
  isKeptRunning: false,
  importTier: { is: 'needs-app-open' },
  isAway: false,
  canRetry: false,
  goesOnLater: false,
};
type WorkingProps = Scene & {
  run: ImportRun;
  task?: Partial<RunSurroundings>;
  notice?: 'running';
  question?: PipelineQuestion;
};

/** The record is the one that the task list has for this run. */
function Working({ archive, run, task, notice, question }: WorkingProps) {
  const { t } = useTranslation('video');
  const ask = useAskRunQuestion();
  const record: TaskRecord = { ...importRunFacts(run, { ...around, ...task }), owner: 'story', updatedAt: 1 };
  const holdUp = useHoldUp(record);
  const hasFailed = run.phase === 'failed';
  useEffect(() => {
    if (question) {
      void ask(question);
    }
  }, [ask, question]);
  return (
    <WorkingView
      notice={notice ? t('wizard.working.running') : holdUp}
      onStop={hasFailed ? null : noop}
      next={
        hasFailed && task?.canRetry ? { label: t('wizard.pick.again'), onPress: noop, testID: 'import-retry' } : null
      }
      onClose={noop}
    >
      <TaskPageView
        record={record}
        hero={
          <RunGrid
            items={runItems(run, (_video, place) => (place === run.videos.length - 5 ? 0.6 : null))}
            renderStill={(id) => (
              <AttemptStill archive={archive} attempt={importedVideo(numberOf(id))} style={styles.still} isPlain />
            )}
          />
        }
      />
    </WorkingView>
  );
}
const numberOf = (id: string) => Number(id.split('-').at(-1));

const picture = (index: number) => {
  const climb = STORY_CLIMBS[index % STORY_CLIMBS.length];
  return (
    <StoryClimbThumbnail
      climbUuid={climb.uuid}
      frames={climb.frames}
      boardName={STORY_BOARD.boardName}
      layoutId={STORY_BOARD.layoutId}
      sizeId={STORY_BOARD.sizeId}
      setIds={STORY_BOARD.setIds}
      size={{ width: 44, height: 56 }}
    />
  );
};
const gradeOf = (climbIndex: number) => ({ label: IMPORT_CLIMBS[climbIndex].grade, color: VIOLET });

type CheckProps = Scene & {
  is: 'climb' | 'climbs' | 'send' | 'attempt' | 'open' | 'split' | 'gone';
  notice?: 'failed';
  /** The video itself: its menu, the cut that it gets, and the question before a remove. */
  menu?: 'remove' | 'split';
  isTrimmed?: boolean;
  /** The check found the finish. */
  hasFinish?: boolean;
  last?: 'climb' | 'skip';
  asksRemove?: boolean;
};

function Check({ archive, photos, is, notice, menu = 'split', isTrimmed, hasFinish, last, asksRemove }: CheckProps) {
  const { t } = useTranslation('video');
  const askRemove = useAskRemove(archive);
  useEffect(() => {
    if (asksRemove) {
      void askRemove({ id: 'video-0', bytes: 184_000_000 });
    }
  }, [askRemove, asksRemove]);
  const lines = { climb: t('check.last.line', { answer: IMPORT_CLIMBS[0].name }), skip: t('check.last.skipped') };
  const ids = ['video-0', 'video-1', 'video-2', 'video-3'];
  const footage = (shot: number) => <StoryFootage photos={photos} shot={shot} isRounded />;
  const time = '18:20';
  const outcomes = (suggested: 'send' | 'try' | null): CheckChoice[] => [
    { id: 'try', label: t('bulk.attempt'), suggestedBy: suggested === 'try' ? 'log' : null },
    { id: 'send', label: t('bulk.ascent'), suggestedBy: suggested === 'send' ? 'scan' : null },
  ];
  const about = (
    <ClimbHeadingView
      name={IMPORT_CLIMBS[2].name}
      grade={gradeOf(2)}
      detail={['Kilter Board Original', '40°', time].join(' · ')}
      picture={picture(2)}
    />
  );
  const reasons = [t('bulk.wall', { time }), t('bulk.logged', { time: '18:52' }), t('check.whichClimb.previous')];
  const climbs = {
    answers: [
      ...reasons.map((line, index) => ({ id: String(index), climb: importedClimb(index), line })),
      { id: 'other', climb: null, line: t('check.whichClimb.other') },
    ],
    renderAnswer: ({ id, climb, line }: ListedAnswer) =>
      climb ? (
        <ClimbAnswerRowView
          id={id}
          name={climb.climbName}
          line={[line, 'Kilter Board Original', '40°'].join(' · ')}
          grade={gradeOf(Number(id))}
          picture={picture(Number(id))}
          onAnswer={noop}
        />
      ) : (
        <InsetGroupedActionRow icon="search" label={line} onPress={noop} />
      ),
  };
  const cards = {
    climb: { question: t('check.whichClimb.question', { count: 1 }), climbs },
    climbs: {
      question: t('check.whichClimb.question', { count: ids.length }),
      climbs,
      strip: <VideoStrip ids={ids} shown={ids[1]} onShow={noop} renderStill={(id) => footage(numberOf(id))} />,
    },
    send: { question: t('check.sendOrAttempt.question'), about, choices: outcomes('send') },
    attempt: { question: t('check.sendOrAttempt.question'), about, choices: outcomes('try') },
    open: { question: t('check.sendOrAttempt.question'), about, choices: outcomes(null) },
    split: {
      question: t('check.splitVideo.question', { count: 3 }),
      choices: [
        { id: 'keep', label: t('check.splitVideo.keep'), suggestedBy: null },
        { id: 'split', label: t('check.splitVideo.split'), suggestedBy: null },
      ],
    },
    gone: {
      question: t('check.gone.question'),
      row: (
        <InsetGroupedList separatorInset="gutter">
          <InsetGroupedActionRow label={t('check.gone.remove')} onPress={noop} destructive />
        </InsetGroupedList>
      ),
    },
  };
  return (
    <CheckView
      position={{ index: is === 'climb' ? 1 : 2, total: 3 }}
      filed={is === 'open' ? 0 : 9}
      needLook={is === 'climb' ? 3 : 2}
      notice={notice ? t('attempts.changeFailed') : null}
      player={
        <>
          <View style={styles.footage}>{footage(is === 'climb' ? 0 : 4)}</View>
          {hasFinish ? <ReplayFinish onPress={noop} /> : null}
        </>
      }
      menu={
        is === 'gone'
          ? undefined
          : {
              id: is,
              onChooseClimb: is === 'climbs' ? noop : null,
              onSplit: menu === 'split' ? noop : null,
              onRemove: noop,
            }
      }
      trimmed={isTrimmed ? { time: '0:16', onUndo: noop } : null}
      last={last ? { line: lines[last], onUndo: noop } : null}
      onAnswer={noop}
      onSkip={noop}
      onClose={noop}
      {...cards[is]}
    />
  );
}

const intro = { isBusy: false, problem: null, onPick: noop, onClose: noop };
const working = (name: string, props: Omit<WorkingProps, keyof Scene>) =>
  onStage(name, (scene) => <Working {...scene} {...props} />);
const check = (name: string, props: Omit<CheckProps, keyof Scene>) =>
  onStage(name, (scene) => <Check {...scene} {...props} />, true);
const mobileData: PipelineQuestion = { about: 'mobile-data', count: 4 };
const copies: PipelineQuestion = { about: 'copies', count: 4, bytes: 820_000_000 };

const stories: StoryModule = {
  title: 'Import wizard',
  stories: {
    pickIntro: onStage('Pick: the first time', () => <PickIntroView {...intro} isOff={false} onSettings={null} />),
    pickNoAccess: onStage('Pick: no access to Photos', () => <PickIntroView {...intro} isOff onSettings={noop} />),
    workingGetting: working('Working: getting videos', { run: importRun('copying', { landed: 7 }) }),
    workingMatching: working('Working: matching', { run: importRun('matching') }),
    workingChecking: working('Working: checking for sends', {
      run: importRun('checking'),
      task: { scan: 'running', isKeptRunning: true },
    }),
    workingAndroid: working('Working: Android has no check', {
      run: importRun('matching'),
      task: { phases: phasesOf(false) },
    }),
    workingOffline: working('Working: waits for a signal', {
      run: importRun('waiting', { isOffline: true, waitingFor: 'logbook' }),
    }),
    workingRunning: working('Working: one was at work already', {
      run: importRun('copying', { landed: 7 }),
      notice: 'running',
    }),
    workingFailed: working('Working: nothing came in', {
      run: importRun('failed', { landed: 0, rest: 'failed' }),
      task: { canRetry: true },
    }),
    workingFailedSome: working('Working: stopped with some in', {
      run: importRun('failed', { landed: 7, rest: 'failed' }),
      task: { canRetry: true },
    }),
    askMobileData: working('Question: mobile data', {
      run: importRun('waiting', { landed: 8, questions: [mobileData], waitingFor: 'answer' }),
      question: mobileData,
    }),
    askCopies: working('Question: copies', {
      run: importRun('waiting', { landed: 8, rest: 'held', questions: [copies], waitingFor: 'answer' }),
      question: copies,
    }),
    checkClimb: check('Check: which climb', { is: 'climb' }),
    checkClimbs: check('Check: which climb, for 4 videos', { is: 'climbs' }),
    checkSend: check('Check: looks like a send', { is: 'send' }),
    checkAttempt: check('Check: logged as an attempt', { is: 'attempt' }),
    checkOpen: check('Check: no suggestion (Android)', { is: 'open' }),
    checkSplit: check('Check: split a video', { is: 'split' }),
    checkGone: check('Check: the video is gone', { is: 'gone' }),
    checkNotSaved: check('Check: the answer did not save', { is: 'send', notice: 'failed' }),
    checkMenu: check('Check: a waiting video that can be split', { is: 'climb', last: 'skip' }),
    checkMenuAndroid: check('Check: only Remove in the menu (Android)', { is: 'open', menu: 'remove' }),
    checkRemove: check('Check: asks before it removes', { is: 'climb', asksRemove: true }),
    checkSplitOld: check('Check: split a video of an earlier import', { is: 'split', last: 'climb' }),
    checkTrimmed: check('Check: with a suggested trim', { is: 'send', isTrimmed: true }),
    checkFinish: check('Check: replay the finish', { is: 'send', hasFinish: true }),
    checkUndo: check('Check: take the last answer back', { is: 'open', last: 'climb' }),
  },
};
export default stories;

const styles = StyleSheet.create({
  still: { width: '100%', height: '100%', borderRadius: 0 },
  footage: {
    flex: 1,
    aspectRatio: 9 / 16,
    alignSelf: 'center',
    borderRadius: borderRadius.lg,
    overflow: 'hidden',
  },
});
