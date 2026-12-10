import { useEffect, useRef, useState } from 'react';
import { AppState, Button, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { isDevice } from 'expo-device';
import {
  cancelVideoTranscode,
  cleanupVideoTranscodeOutputs,
  getVideoTranscodeProgress,
  isVideoTranscodeAvailable,
  previewTranscodedVideo,
  transcodeVideo,
  type VideoTranscodeResult,
} from '../../../modules/video-transcode-spike/src';
import { useTheme } from '../../providers/theme-provider';
import { summarizeTranscode, transcodeReport } from './measurements';

type Selection = { uri: string; kind: 'synthetic' | 'selected'; label: string };
const FIXTURES = ['portrait-60s', 'landscape-60s', 'invalid'] as const;

/** Internal, English-only lab, matching the other isolated native story tools. */
export default function VideoTranscodeSpike() {
  const { systemColors: colors } = useTheme();
  const { fixture } = useLocalSearchParams<{ fixture?: string }>();
  const [selection, setSelection] = useState<Selection | null>(null);
  const [result, setResult] = useState<VideoTranscodeResult | null>(null);
  const [status, setStatus] = useState('Choose a video. Nothing is uploaded.');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [reportUri, setReportUri] = useState<string | null>(null);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const available = Platform.OS === 'ios' && isVideoTranscodeAvailable();

  useEffect(() => {
    mountedRef.current = true;
    const subscription = AppState.addEventListener('change', (state) => {
      // The spike does not claim a background execution guarantee.
      if (state === 'background' && busyRef.current) void cancelVideoTranscode().catch(() => undefined);
    });
    return () => {
      mountedRef.current = false;
      subscription.remove();
      void cancelVideoTranscode().catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    // A simulator-only fixture selector, not an arbitrary file/URL deep-link reader.
    if (isDevice || !fixture || !FIXTURES.some((name) => name === fixture) || busyRef.current) return;
    const file = new File(Paths.document, 'video-transcode-spike-fixtures', `${fixture}.mp4`);
    if (!file.exists) {
      setStatus('Fixture missing. Follow the simulator setup in the spike runbook.');
      return;
    }
    setSelection({ uri: file.uri, kind: 'synthetic', label: `Synthetic fixture: ${fixture}` });
    setResult(null);
    setReportUri(null);
    setStatus('Fixture ready. Select an export preset.');
  }, [fixture]);

  async function pickVideo() {
    if (busyRef.current) return;
    try {
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['videos'],
        allowsEditing: false,
        videoExportPreset: ImagePicker.VideoExportPreset.Passthrough,
        preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Current,
      });
      if (picked.canceled || !mountedRef.current) return;
      setSelection({ uri: picked.assets[0].uri, kind: 'selected', label: 'Selected library video' });
      setResult(null);
      setReportUri(null);
      setStatus('Video ready. Picker/download time is excluded from export timing.');
    } catch {
      setStatus('Could not read the video. Check Photos access and try a downloaded clip.');
    }
  }

  async function run(preset: '720p' | '1080p') {
    if (!selection || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setProgress(0);
    setResult(null);
    setReportUri(null);
    setStatus(`Exporting ${preset}…`);
    let polling = false;
    const timer = setInterval(() => {
      if (polling) return;
      polling = true;
      void getVideoTranscodeProgress()
        .then((snapshot) => {
          if (mountedRef.current && busyRef.current) setProgress(snapshot.progress);
        })
        .catch(() => undefined)
        .finally(() => {
          polling = false;
        });
    }, 250);
    try {
      const completed = await transcodeVideo(selection.uri, preset);
      if (!mountedRef.current) return;
      setResult(completed);
      const report = transcodeReport(completed, selection.kind);
      const directory = new Directory(Paths.document, 'video-transcode-spike-reports');
      directory.create({ intermediates: true, idempotent: true });
      const file = new File(directory, 'latest.json');
      await file.write(JSON.stringify(report, null, 2));
      if (mountedRef.current) {
        setReportUri(file.uri);
        setStatus('Export complete. Preview the picture, orientation, and sound.');
      }
      console.log(`[video-transcode-spike] ${JSON.stringify(report)}`);
    } catch (error: unknown) {
      if (mountedRef.current) {
        const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'UNKNOWN';
        setStatus(`Export/report did not finish (${code}). The source video is unchanged.`);
      }
    } finally {
      clearInterval(timer);
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }

  async function cancel() {
    if (!busyRef.current) return;
    // Set this before awaiting: native completion can arrive before its cancel
    // acknowledgement, and the terminal status must remain visible.
    setStatus('Cancellation requested. Waiting for native export to stop.');
    try {
      await cancelVideoTranscode();
    } catch {
      if (mountedRef.current && busyRef.current) {
        setStatus('Could not request cancellation. Wait for the export to finish.');
      }
    }
  }

  async function preview() {
    if (!result || busyRef.current) return;
    try {
      await previewTranscodedVideo(result.outputUri);
    } catch {
      setStatus('Could not open the exported video. Try exporting again.');
    }
  }

  async function shareReport() {
    if (!reportUri || busyRef.current) return;
    try {
      if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing unavailable');
      await Sharing.shareAsync(reportUri, { mimeType: 'application/json', UTI: 'public.json' });
    } catch {
      setStatus('Could not open the share sheet. The report remains on this device.');
    }
  }

  async function clearExports() {
    if (busyRef.current) return;
    try {
      await cleanupVideoTranscodeOutputs();
      setResult(null);
      setReportUri(null);
      setStatus('Generated videos cleared. The source and latest measurement report remain.');
    } catch {
      setStatus('Could not clear generated videos. Wait for any active export.');
    }
  }

  const measured = result ? summarizeTranscode(result) : null;
  return (
    <SafeAreaView style={[styles.fill, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.title, { color: colors.label }]}>Video export lab</Text>
        <Text style={{ color: colors.secondaryLabel }}>
          {isDevice ? 'Physical device benchmark' : 'Simulator: flow validation only; not phone performance'}
        </Text>
        <Text style={{ color: colors.secondaryLabel }}>
          Local H.264/AAC MP4. Presets choose bitrate automatically. No upload or analytics.
        </Text>
        {!available && (
          <Text accessibilityRole="alert" style={{ color: colors.label }}>
            Requires an iOS Debug build with VideoTranscodeSpike. Rebuild the native app; an OTA update is insufficient.
          </Text>
        )}
        <Button title="Choose video" onPress={() => void pickVideo()} disabled={busy || !available} />
        <Text style={{ color: colors.label }}>{selection?.label ?? 'No video selected'}</Text>
        <View style={styles.buttons}>
          <Button title="Export 720p" onPress={() => void run('720p')} disabled={busy || !selection || !available} />
          <Button title="Export 1080p" onPress={() => void run('1080p')} disabled={busy || !selection || !available} />
        </View>
        {busy && <Button title="Cancel export" onPress={() => void cancel()} />}
        <Text accessibilityLiveRegion="polite" style={{ color: colors.label }}>
          {status} {busy ? `${Math.round(progress * 100)}%` : ''}
        </Text>
        {result && measured && (
          <View style={styles.results}>
            <Text style={[styles.heading, { color: colors.label }]}>
              {result.preset}: {result.elapsedSeconds.toFixed(2)} seconds
            </Text>
            <Text style={{ color: colors.label }}>
              {measured.sourceMB.toFixed(2)} → {measured.outputMB.toFixed(2)} MB (
              {Math.abs(measured.reductionPercent).toFixed(1)}%{measured.reductionPercent >= 0 ? ' smaller' : ' larger'}
              )
            </Text>
            <Text style={{ color: colors.label }}>
              {result.output.width} × {result.output.height} · {result.output.durationSeconds.toFixed(2)}s ·{' '}
              {measured.outputMbps.toFixed(2)} Mbps total · {result.output.videoCodec}/
              {result.output.audioCodec ?? 'silent'}
            </Text>
            <Text style={{ color: colors.secondaryLabel }}>
              At an assumed 5 Mbps upload: original {measured.sourceUploadSeconds.toFixed(1)}s; export + smaller upload{' '}
              {measured.exportPlusUploadSeconds.toFixed(1)}s. No network transfer was measured.
            </Text>
            <Text style={{ color: colors.secondaryLabel }}>
              Thermal: {result.thermalStateBefore} → {result.thermalStateAfter}. {result.deviceModel}, iOS{' '}
              {result.osVersion}.
            </Text>
            <Button title="Preview exported video" onPress={() => void preview()} disabled={busy} />
            <Button title="Share measurement JSON" onPress={() => void shareReport()} disabled={busy || !reportUri} />
          </View>
        )}
        <Button title="Clear generated videos" onPress={() => void clearExports()} disabled={busy || !available} />
        <Text style={{ color: colors.secondaryLabel }}>
          Tomorrow: use a one-minute climbing clip. Run both presets three times; inspect footwork, chalk, audio and HDR
          colour. Keep the app in the foreground. Share each result before the next run.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { padding: 20, gap: 16 },
  title: { fontSize: 28, fontWeight: '700' },
  heading: { fontSize: 20, fontWeight: '600' },
  buttons: { flexDirection: 'row', justifyContent: 'space-around' },
  results: { gap: 12 },
});
