// Opt-in tester tool within Developer > Video links. It does not use the archive, logbook or posting queue.
import { useLayoutEffect, useRef, useState } from 'react';
import { AppState, ScrollView, type ScrollViewInstance, View } from 'react-native';
import * as Application from 'expo-application';
import * as Clipboard from 'expo-clipboard';
import * as Device from 'expo-device';
import { PostHogMaskView } from 'posthog-react-native';
import { useKeepAwakeWhile } from '../../hooks/use-keep-awake-while';
import { type FinishGroup, summarizeFinishes } from '../../lib/video-links/finish-summary';
import { type FinishBatch, measureFinishes, pickFinishBatch } from '../../lib/video-links/measure-finishes';
import { useTheme } from '../../providers/theme-provider';
import { Button } from '../Button';
import { SectionHeader } from '../SectionHeader';
import { Text } from '../Text';

type Run = { group: FinishGroup; reverse: boolean };
type Report = { group: FinishGroup; complete: boolean; text: string };
const groups = [
  ['mixed', 'Mixed or unknown'],
  ['sends', 'All sends'],
  ['attempts', 'All attempts'],
] as const;

function version() {
  const build = Application.nativeBuildVersion ?? 'unknown';
  const app = Application.nativeApplicationVersion ?? 'unknown';
  return [
    'Boardsesh ' + app + ' (' + build + ')',
    Device.modelName ?? 'iPhone',
    'iOS ' + (Device.osVersion ?? 'unknown'),
  ].join(' · ');
}

export function FinishCheck({ back }: { back: () => void }) {
  const { systemColors, spacing } = useTheme();
  const [batch, setBatch] = useState<FinishBatch>();
  const [reports, setReports] = useState<Report[]>([]);
  const [note, setNote] = useState('');
  const [picking, setPicking] = useState(false);
  const [progress, setProgress] = useState<number>();
  const pickingJob = useRef<AbortController | null>(null);
  const scanningJob = useRef<AbortController | null>(null);
  const scrolling = useRef<ScrollViewInstance>(null);
  const copyJob = useRef<symbol | null>(null);
  const running = progress !== undefined;
  const busy = running || picking;
  useKeepAwakeWhile(running, 'time-finish-checks');

  useLayoutEffect(() => {
    const change = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        scanningJob.current?.abort();
      }
    });
    return () => {
      change.remove();
      scanningJob.current?.abort();
      pickingJob.current?.abort();
      scanningJob.current = null;
      pickingJob.current = null;
      copyJob.current = null;
    };
  }, []);

  const pick = async () => {
    if (pickingJob.current || scanningJob.current || AppState.currentState !== 'active') {
      return;
    }
    const job = new AbortController();
    pickingJob.current = job;
    copyJob.current = null;
    setPicking(true);
    setNote('');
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
      } else if (!result.videos.length) {
        setNote('None of these videos can be checked. Allow them in Photos and try again.' + previous);
      } else {
        setBatch(result);
        setReports([]);
      }
    } catch {
      if (!job.signal.aborted) {
        setNote('Could not open this selection. Try picking again.' + previous);
      }
    } finally {
      if (pickingJob.current === job) {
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
      const report = { group, complete: result.status === 'complete', text: label + '\n' + summarizeFinishes(result) };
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
  const totals = [version(), ...reports.map(({ text }) => text)].join('\n\n');
  const copy = async () => {
    const job = Symbol();
    copyJob.current = job;
    const copied = await Clipboard.setStringAsync(totals).catch(() => false);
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
              Checking videos · {progress} of {batch?.requested} processed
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
              </>
            ) : null}
            {batch ? (
              <>
                <SectionHeader title={batch.videos.length + ' of ' + batch.requested + ' linked'} />
                <Text variant="footnote" color={systemColors.secondaryLabel}>
                  Start a run by choosing what you picked. This labels the whole batch for your report and never changes
                  a prediction. Leave this screen open and unplug your phone to measure battery use.
                </Text>
                <View style={{ gap: spacing[2] }}>
                  {first?.complete ? (
                    <Button
                      title="Run in reverse order"
                      variant="tonal"
                      disabled={busy}
                      onPress={() => void start({ group: first.group, reverse: true })}
                    />
                  ) : null}
                  {groups.map(([group, label]) => (
                    <Button
                      key={group}
                      title={label}
                      variant="outlined"
                      disabled={busy}
                      onPress={() => void start({ group, reverse: false })}
                    />
                  ))}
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
