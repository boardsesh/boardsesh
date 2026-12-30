import { PostHogMaskView } from 'posthog-react-native';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useKeepAwakeWhile } from '../../hooks/use-keep-awake-while';
import { endingScan } from '../../lib/attempts/ending-scan-engine';
import { readVideos } from '../../lib/attempts/check-questions/read-videos';
import { isGoneCard } from '../../lib/attempts/import-wizard/check-pass';
import { leftoverTurns } from '../../lib/attempts/import-wizard/leftover-turns';
import { isGoing, wizardStep } from '../../lib/attempts/import-wizard/wizard-step';
import { isAtWork } from '../../lib/long-tasks/adapters/import-run-phases';
import type { AttemptProject } from '../../lib/attempts/types';
import { AlwaysDark } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { EmptyState } from '../EmptyState';
import { ReadableColumn } from '../ReadableColumn';
import { SheetTopBar } from '../SheetTopBar';
import { holdWizard, type ImportStep, type ReviewIntent } from '../attempts/open-review';
import { useImportRun } from '../attempts/use-import-run';
import { useSpokenPlace } from '../attempts/use-spoken-place';
import { storyColors as colors } from '../story-player/story-palette';
import { Text } from '../Text';
import { AttemptGrade } from '../your-videos/AttemptGrade';
import { CheckDetour } from './CheckDetours';
import { CheckStep } from './CheckStep';
import { DoneView } from './DoneView';
import { PickIntro } from './PickIntro';
import { useCheck } from './use-check';
import { useCheckText } from './use-check-text';
import { useCountSteps } from './use-count-steps';
import { useDone } from './use-done';
import { useCheckHold } from './use-import-run';
import { useLastAnswer } from './use-last-answer';
import { useRunQuestions } from '../attempts/use-run-questions';
import { useWizardPick } from './use-wizard-pick';
import { WorkingStep } from './WorkingStep';

export type ImportWizardProps = ReviewIntent & {
  focused: boolean;
  /** From a message that was tapped while this screen was open already. */
  asked?: ImportStep;
  onClose: () => void;
};

const gradeOf = (project: AttemptProject) => <AttemptGrade project={project} />;
const comesIn = FadeIn.duration(200);

/** Pick, Working, Check, Done. The import itself is `importPipeline`, which goes on without this screen. */
export function ImportWizard({ focused, asked, onClose, ...intent }: ImportWizardProps) {
  const { archive, mode, session, hidden } = intent;
  const { t } = useTranslation('video');
  const textOf = useCheckText();
  const { top } = useSafeAreaInsets();
  const run = useImportRun();
  const hold = useCheckHold();
  const pick = useWizardPick({ intent, run, isInFront: focused, onClose });
  const [wanted, setWanted] = useState<ImportStep | null>(intent.step ?? (mode === 'resume' ? 'check' : null));
  const [isAboutRun, setAboutRun] = useState(
    () => mode === 'add' || intent.step !== undefined || (!hidden && run !== null && isGoing(run)),
  );
  /** The import was over before the app started, so its run is not known any more. What it filed is. */
  const [isFromBefore] = useState(() => mode !== 'add' && run === null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(holdWizard, []);
  const [isAsking, setAsking] = useState(false);
  const check = useCheck({ archive, run, isAboutRun, isAsking: focused && isAsking, hidden, session });
  // What they opened over a question stays, also when the run answers that question meanwhile.
  const cards = check.detour ? Math.max(1, check.cardCount ?? 0) : check.cardCount;
  const step = wizardStep({ run, isPicking: pick.isPicking, wanted, cards, isFromBefore });
  useEffect(() => {
    // Stay on these two, whatever the run does next: a question must not go away under a thumb.
    if ((step === 'check' && check.cardCount) || (step === 'done' && check.cardCount !== null)) {
      setWanted(step);
    }
  }, [step, check.cardCount]);
  useEffect(() => {
    // After the one above, so that what they tapped has the last word.
    if (asked) {
      setWanted(asked);
      setAboutRun(true);
    }
  }, [asked]);
  const done = useDone({
    archive,
    run: isAboutRun ? run : null,
    isAboutRun,
    waiting: check.waiting,
    settled: check.settled,
    context: check.context,
    session,
    isShown: step === 'done',
    onTakeBack: check.forgetLast,
  });
  useEffect(() => setAsking(step === 'check'), [step]);
  const last = useLastAnswer(check.last);
  useCountSteps({ step, left: check.needLook, isAboutRun, trimmed: done.trimmed, counts: check.counts });
  const place = run && `${run.id} ${run.phase} ${run.questions[0]?.about ?? ''}`;
  useEffect(() => setProblem(null), [place]);
  useRunQuestions(run, focused && step !== 'pick' && !check.detour, setProblem);
  useKeepAwakeWhile(focused && step === 'working' && run !== null && isAtWork(run), 'video-import');

  const isChecking = step === 'check';
  const videos = useMemo(
    () => new Map((isChecking ? readVideos(check.waiting, check.context) : []).map((video) => [video.id, video])),
    [isChecking, check.waiting, check.context],
  );
  const { card } = check;
  const question = card && (isGoneCard(card) ? t('check.gone.question') : textOf(card.question));
  const savedWords = done.saved ? t('wizard.done.saved', { count: done.saved }) : t('wizard.done.none');
  const spoken = {
    pick: null,
    working: t('attempts.import'),
    check: question ? `${t('check.position', check.position)}, ${question}` : null,
    done: done.isReading ? null : savedWords,
  };
  useSpokenPlace(check.detour ? null : spoken[step], focused);

  const notice = problem ?? (pick.isTaken ? t('wizard.working.running') : null);
  const isSavingPower = isAboutRun && hold === 'low-power';
  const autoFiled = isAboutRun ? (run?.filing.autoFiled ?? 0) : 0;

  const content = () => {
    if (step === 'pick') {
      if (pick.gate.step) {
        return <PickIntro gate={pick.gate} step={pick.gate.step} />;
      }
      return pick.problem ? (
        <>
          <SheetTopBar
            title={t('attempts.import')}
            leading={{ kind: 'close', onPress: onClose }}
            trailing={{
              label: t('wizard.pick.again'),
              kind: 'forward',
              prominent: true,
              onPress: () => void pick.again(),
              testID: 'import-again',
            }}
          />
          <EmptyState size="screen" title={pick.problem} />
        </>
      ) : (
        <SheetTopBar title={t('attempts.import')} leading={{ kind: 'close', onPress: onClose }} />
      );
    }
    if (step === 'working' && run) {
      return <WorkingStep archive={archive} run={run} waiting={check.waiting} notice={notice} onClose={onClose} />;
    }
    if (step === 'done' && !done.isReading) {
      return (
        <DoneView
          archive={archive}
          saved={done.saved}
          filed={done.filed}
          pictures={done.pictures}
          covers={done.covers}
          toPost={done.toPost}
          toLog={done.toLog}
          toShare={done.toShare}
          leftToCheck={check.leftToCheck}
          readyCount={check.readyCount}
          takingSpace={done.takingSpace}
          missed={done.missed}
          onRetry={done.retry}
          notice={check.error ?? done.notice ?? (isSavingPower ? t('wizard.done.lowPower') : null)}
          last={
            last && {
              ...last,
              onUndo: () => {
                if (last.onUndo()) {
                  setWanted('check');
                }
              },
            }
          }
          isUndoing={done.isUndoing}
          renderGrade={gradeOf}
          onUndo={done.undo}
          onUndoTrim={done.undoTrim}
          onUndoAll={() => void done.undoAll()}
          onPost={done.post}
          onLog={done.log}
          onShare={done.share}
          onCheck={() => {
            check.again();
            // A tap is what lifts a Stop of the check of how they end, also one from before a restart.
            void endingScan.start('import');
            leftoverTurns?.ask();
            setWanted('check');
          }}
          onSaveReady={check.saveReady}
          onSeeAll={done.seeAll}
          onClose={onClose}
        />
      );
    }
    return card && step === 'check' ? (
      <CheckStep
        archive={archive}
        check={check}
        videos={videos}
        filed={autoFiled}
        notice={problem}
        isCovered={!focused}
        onClose={onClose}
      />
    ) : (
      <>
        <SheetTopBar title={t('attempts.import')} leading={{ kind: 'close', onPress: onClose }} />
        <View style={styles.reading}>
          <ActivityIndicator color={colors.accent} />
          <Text color={colors.label} accessibilityLiveRegion="polite">
            {step === 'done' ? t('wizard.done.reading') : t('check.reading')}
          </Text>
        </View>
      </>
    );
  };

  return (
    <AlwaysDark>
      <PostHogMaskView style={styles.stage}>
        {isChecking && check.detour ? (
          <CheckDetour archive={archive} check={check} detour={check.detour} videos={videos} focused={focused} />
        ) : (
          <Animated.View key={step} entering={comesIn} style={[styles.fill, { paddingTop: top }]}>
            {/* The video beside its question takes the whole window. Everything else is for reading. */}
            {isChecking ? content() : <ReadableColumn style={styles.fill}>{content()}</ReadableColumn>}
          </Animated.View>
        )}
        {step === 'done' ? done.sheet : null}
      </PostHogMaskView>
    </AlwaysDark>
  );
}

const styles = StyleSheet.create({
  stage: { flex: 1, backgroundColor: colors.ground },
  fill: { flex: 1 },
  reading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing[3] },
});
