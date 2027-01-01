// Opt-in tester tool within Developer > Video links. It does not use the archive, logbook or posting queue.
import { useLayoutEffect, useRef, useState } from 'react';
import { AppState, Platform, ScrollView, type ScrollViewInstance, View } from 'react-native';
import * as Application from 'expo-application';
import * as Clipboard from 'expo-clipboard';
import * as Device from 'expo-device';
import { PostHogMaskView } from 'posthog-react-native';
import { useKeepAwakeWhile } from '../../hooks/use-keep-awake-while';
import { readMobileReleaseContext } from '../../lib/release-context';
import { compareFinishes, markSends } from '../../lib/video-links/finish-accuracy';
import { describeSkips } from '../../lib/video-links/finish-skips';
import {
  type FinishGroup,
  type FinishMeasurement,
  finishSoftware,
  summarizeFinishes,
} from '../../lib/video-links/finish-summary';
import {
  type FinishBatch,
  measureFinishes,
  pickFinishBatch,
  retainFinishLinks,
} from '../../lib/video-links/measure-finishes';
import { canRepeatInBackground, repeatInBackground } from '../../lib/video-links/repeat-in-background';
import { useTheme } from '../../providers/theme-provider';
import { Button } from '../Button';
import { SectionHeader } from '../SectionHeader';
import { Text } from '../Text';

type Run = { group: FinishGroup; reverse: boolean };
type Report = { text: string; baseline?: FinishMeasurement };
const groups = [
  ['mixed', 'Mixed or unknown'],
  ['sends', 'All sends'],
  ['attempts', 'All attempts'],
] as const;

function version() {
  const build = Application.nativeBuildVersion ?? 'unknown';
  const app = Application.nativeApplicationVersion ?? 'unknown';
  const device = [
    'Boardsesh ' + app + ' (' + build + ')',
    Device.modelName ?? 'Unknown phone',
    (Platform.OS === 'android' ? 'Android ' : 'iOS ') + (Device.osVersion ?? 'unknown'),
  ].join(' · ');
  return [device, finishSoftware(readMobileReleaseContext())].join('\n');
}

export function FinishCheck({ back }: { back: () => void }) {
  const { systemColors, spacing } = useTheme();
  const [header] = useState(version);
  const [batch, setBatch] = useState<FinishBatch>();
  const [answers, setAnswers] = useState<readonly boolean[]>();
  const [started, setStarted] = useState(false);
  const [reports, setReports] = useState<Report[]>([]);
  const [comparison, setComparison] = useState<string>();
  const [note, setNote] = useState('');
  const [picking, setPicking] = useState(false);
  const [progress, setProgress] = useState<number | 'locking'>();
  const pickingJob = useRef<AbortController | null>(null);
  const scanningJob = useRef<AbortController | null>(null);
  const backgroundJob = useRef<AbortController | null>(null);
  const scrolling = useRef<ScrollViewInstance>(null);
  const copyJob = useRef<symbol | null>(null);
  const running = progress !== undefined;
  const busy = running || picking;
  useKeepAwakeWhile(running, 'time-finish-checks');

  useLayoutEffect(() => {
    void retainFinishLinks();
    const change = AppState.addEventListener('change', (state) => {
      if (state !== 'active' && !backgroundJob.current) {
        scanningJob.current?.abort();
      }
    });
    return () => {
      change.remove();
      scanningJob.current?.abort();
      pickingJob.current?.abort();
      void retainFinishLinks();
      scanningJob.current = null;
      backgroundJob.current = null;
      pickingJob.current = null;
      copyJob.current = null;
    };
  }, []);

  const pick = async (sendsFrom?: FinishBatch) => {
    if (pickingJob.current || scanningJob.current || AppState.currentState !== 'active') {
      return;
    }
    const job = new AbortController();
    pickingJob.current = job;
    copyJob.current = null;
    setPicking(true);
    setNote('');
    let keep = batch;
    const previous = batch ? ' Previous selection kept.' : '';
    try {
      const result = await pickFinishBatch(job.signal);
      if (job.signal.aborted) {
        return;
      }
      if (!result) {
        setNote(previous.trim());
      } else if (result === 'access') {
        setNote('Allow Photos access in Settings to check local videos.' + previous);
      } else if (!result.videos.length || (sendsFrom && result.requested !== result.videos.length)) {
        const reasons = describeSkips(result.requested - result.videos.length, result.skipCounts);
        setNote([reasons ?? 'Could not link every video.', previous.trim()].filter(Boolean).join('\n'));
      } else if (sendsFrom) {
        const marks = markSends(sendsFrom, result);
        if (marks) {
          setAnswers(marks);
        } else {
          setNote('Pick only sends from this batch, leaving at least one attempt.' + previous);
        }
      } else {
        keep = result;
        setBatch(result);
        setAnswers(undefined);
        setStarted(false);
        setReports([]);
        setComparison(undefined);
      }
    } catch {
      if (!job.signal.aborted) {
        setNote('Could not open this selection. Try picking again.' + previous);
      }
    } finally {
      if (pickingJob.current === job) {
        void retainFinishLinks(keep);
        pickingJob.current = null;
        setPicking(false);
      }
    }
  };

  const start = async ({ group, reverse }: Run) => {
    if (!batch || pickingJob.current || scanningJob.current || AppState.currentState !== 'active') {
      return;
    }
    const job = new AbortController();
    scanningJob.current = job;
    copyJob.current = null;
    setStarted(true);
    if (!reverse) {
      setComparison(undefined);
    }
    setReports((current) => (reverse ? current.slice(0, 1) : []));
    setNote('');
    const order = reverse ? { ...batch, videos: [...batch.videos].reverse() } : batch;
    setProgress(batch.requested - batch.videos.length);
    try {
      scrolling.current?.scrollTo({ y: 0, animated: false });
      const result = await measureFinishes(order, group, job.signal, setProgress);
      if (scanningJob.current !== job) {
        return;
      }
      const label = reverse ? 'Reverse order' : 'Picker order';
      const comparison = compareFinishes(answers, result, reverse ? reports[0].baseline : undefined);
      const report = {
        text: [label, comparison.text, summarizeFinishes(result)].filter(Boolean).join('\n'),
        baseline: comparison.baseline,
      };
      setReports((current) => (reverse ? [current[0], report] : [report]));
      if (result.status === 'cooling') {
        setNote('Let the phone cool down before trying again.');
      } else if (result.status === 'interrupted') {
        setNote('The scanner was interrupted. Try again with the app in front.');
      }
    } catch {
      if (scanningJob.current === job) {
        setNote('Could not complete the check. No new report.');
      }
    } finally {
      if (scanningJob.current === job) {
        scanningJob.current = null;
        setProgress(undefined);
      }
    }
  };

  const first = reports[0];
  const baseline = first?.baseline;
  const repeatAway = async () => {
    if (!batch || !baseline || pickingJob.current || scanningJob.current || AppState.currentState !== 'active') {
      return;
    }
    const job = new AbortController();
    scanningJob.current = job;
    backgroundJob.current = job;
    copyJob.current = null;
    setNote('');
    setComparison(undefined);
    setProgress('locking');
    try {
      scrolling.current?.scrollTo({ y: 0, animated: false });
      const result = await repeatInBackground(batch, baseline, job, setProgress, answers);
      if (scanningJob.current === job) {
        setComparison(result.report);
        setNote(result.note);
      }
    } catch {
      if (scanningJob.current === job) {
        setNote('Could not complete the background check.');
      }
    } finally {
      if (scanningJob.current === job) {
        scanningJob.current = null;
        backgroundJob.current = null;
        setProgress(undefined);
      }
    }
  };
  const sends = answers?.filter(Boolean).length ?? 0;
  const canMark = !started && batch && batch.requested > 1 && batch.requested === batch.videos.length;
  const totals = [header, ...reports.map(({ text }) => text)].join('\n\n');
  const copy = async (text = totals) => {
    const job = Symbol();
    copyJob.current = job;
    const copied = await Clipboard.setStringAsync(text).catch(() => false);
    if (copyJob.current === job) {
      setNote(copied ? 'Copied totals, phone model and software versions.' : 'Could not copy the report.');
    }
  };
  return (
    <ScrollView ref={scrolling} style={{ backgroundColor: systemColors.groupedBackground }}>
      <PostHogMaskView style={{ padding: spacing[4], gap: spacing[3] }}>
        <SectionHeader title="Time finish checks" />
        {running ? (
          <>
            <Text color={systemColors.label} accessibilityLiveRegion="polite">
              {progress === 'locking'
                ? 'Lock your phone within 15 seconds. Unlocking early stops the test.'
                : `Checking videos · ${progress} of ${batch?.requested} processed`}
            </Text>
            <Button title="Stop" variant="tonal" onPress={() => scanningJob.current?.abort()} />
          </>
        ) : (
          <>
            <Text color={systemColors.secondaryLabel} variant="footnote">
              Pick up to 50 videos stored on this phone. The test runs the finish scanner without importing, logging or
              posting. It skips unavailable or changed videos. Only totals are shown.
            </Text>
            <Button
              title={batch ? 'Pick different videos' : 'Pick videos for this test'}
              disabled={busy}
              variant="tonal"
              onPress={() => void pick()}
            />
            {note ? (
              <Text color={systemColors.label} accessibilityLiveRegion="polite">
                {note}
              </Text>
            ) : null}
            {first ? (
              <>
                <Text variant="footnote" selectable color={systemColors.label}>
                  {totals}
                </Text>
                <Button title="Copy test totals" disabled={busy} onPress={() => void copy()} />
                {comparison ? (
                  <>
                    <Text variant="footnote" selectable color={systemColors.label}>
                      {comparison}
                    </Text>
                    <Button
                      title="Copy comparison totals"
                      disabled={busy}
                      onPress={() => void copy([header, comparison].join('\n\n'))}
                    />
                  </>
                ) : null}
              </>
            ) : null}
            {batch ? (
              <>
                <SectionHeader title={batch.videos.length + ' of ' + batch.requested + ' linked'} />
                <Text variant="footnote" color={systemColors.secondaryLabel}>
                  Leave this screen open and unplug your phone to measure battery use. Your answers stay on this screen
                  and never change a prediction.
                </Text>
                <View style={{ gap: spacing[2] }}>
                  {baseline ? (
                    <Button
                      title="Run in reverse order"
                      variant="tonal"
                      disabled={busy}
                      onPress={() => void start({ group: baseline.group, reverse: true })}
                    />
                  ) : null}
                  {baseline && canRepeatInBackground(baseline) ? (
                    <>
                      <Text variant="footnote" color={systemColors.secondaryLabel}>
                        Compare the same videos with the phone locked. Lock within 15 seconds and wait for the card to
                        finish.
                      </Text>
                      <Button
                        title="Repeat in background"
                        variant="tonal"
                        disabled={busy}
                        onPress={() => void repeatAway()}
                      />
                    </>
                  ) : null}
                  {canMark ? (
                    <>
                      <Text variant="footnote" color={systemColors.secondaryLabel}>
                        Know every result? For a mixed batch with one try per video, pick all the sends again before
                        scanning. Every other video counts as an attempt.
                      </Text>
                      <Button
                        title={answers ? 'Change sends' : 'Pick just the sends'}
                        variant="tonal"
                        disabled={busy}
                        onPress={() => void pick(batch)}
                      />
                      {answers ? (
                        <Button
                          title="Clear answers"
                          variant="text"
                          disabled={busy}
                          onPress={() => {
                            setAnswers(undefined);
                            setNote('');
                          }}
                        />
                      ) : null}
                    </>
                  ) : null}
                  {answers ? (
                    <>
                      <Text color={systemColors.label}>
                        Marked as sends · {sends} · Counted as attempts · {answers.length - sends}
                      </Text>
                      <Button
                        title="Check marked batch"
                        disabled={busy}
                        onPress={() => void start({ group: 'mixed', reverse: false })}
                      />
                    </>
                  ) : (
                    groups.map(([group, label]) => (
                      <Button
                        key={group}
                        title={label}
                        variant="outlined"
                        disabled={busy}
                        onPress={() => void start({ group, reverse: false })}
                      />
                    ))
                  )}
                </View>
              </>
            ) : null}
            <Button title="Back to video links" variant="text" disabled={busy} onPress={back} />
          </>
        )}
      </PostHogMaskView>
    </ScrollView>
  );
}
