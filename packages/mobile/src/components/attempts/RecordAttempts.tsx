import { Paths } from 'expo-file-system';
import { useIsFocused } from 'expo-router';
import { PostHogMaskView } from 'posthog-react-native';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, BackHandler, ScrollView, StyleSheet, View } from 'react-native';
import { useKeepAwakeWhile } from '../../hooks/use-keep-awake-while';
import { useUnsavedSheetGuard } from '../../hooks/use-unsaved-sheet-guard';
import { loadBoardCodeCamera, type BoardCodeCamera } from '../../lib/board-code-scanner/camera-module';
import { useRecheckOnForeground } from '../../lib/board-code-scanner/use-recheck-on-foreground';
import { nowMs } from '../../lib/clock';
import { openAppSettings } from '../../lib/open-app-settings';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';
import { formatClock } from '../video-compare/format-clock';
import type { MyAttemptsProps } from './MyAttempts';
import { saveTake } from './attempt-import';

type Take = { uri: string; started: number };
type Stage = 'ready' | 'recording' | 'saving';

export function RecordAttempts(props: MyAttemptsProps) {
  const camera = loadBoardCodeCamera();
  useEffect(() => {
    if (!camera) {
      props.onClose();
    }
  }, [camera, props.onClose]);
  return camera ? <Capture {...props} camera={camera} /> : null;
}

// Leave room for the archive journal. The native recorder also stops at its own disk threshold.
const RESERVE = 16 * 1024 * 1024;

function Capture({ archive, project, onClose, camera }: MyAttemptsProps & { camera: BoardCodeCamera }) {
  const { CameraView, useCameraPermissions } = camera;
  const [permission, request, getPermission] = useCameraPermissions();
  useRecheckOnForeground(getPermission);
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { brandColors, systemColors } = useTheme();
  const focused = useIsFocused();
  const [active, setActive] = useState(AppState.currentState !== 'background');
  const cameraRef = useRef<ComponentRef<typeof CameraView>>(null);
  const [ready, setReady] = useState(false);
  const [stage, setStage] = useState<Stage>('ready');
  const [duration, setDuration] = useState(0);
  const [saved, setSaved] = useState(0);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState<Take | null>(null);
  const [front, setFront] = useState(false);
  const busy = useRef(false);
  const shooting = stage === 'recording';
  const canShow = active && focused && permission?.granted === true;
  useKeepAwakeWhile(canShow, 'attempt-camera');
  const { requestClose } = useUnsavedSheetGuard({ visible: true, dirty: !!pending, busy: stage !== 'ready', onClose });

  const stop = useCallback(() => {
    cameraRef.current?.stopRecording();
    setStage('saving');
  }, []);
  useEffect(() => {
    const observer = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        if (shooting) {
          stop();
        }
        setReady(false);
      }
      setActive(state === 'active');
    });
    return () => observer.remove();
  }, [shooting, stop]);
  useEffect(() => {
    if (!focused) {
      setReady(false);
      return;
    }
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (shooting) {
        stop();
      } else {
        void requestClose();
      }
      return true;
    });
    return () => back.remove();
  }, [focused, requestClose, shooting, stop]);

  const save = async (take: Take) => {
    setStage('saving');
    setPending(take);
    await saveTake(archive, project, take.uri, take.started);
    setPending(null);
    setSaved((count) => count + 1);
  };

  const start = async () => {
    if (busy.current || !archive.current()) {
      return;
    }
    busy.current = true;
    setFailed(false);
    try {
      if (pending) {
        await save(pending);
        return;
      }
      // CameraX reads the limit as a signed 32-bit integer in this Expo build.
      const free = Math.min(Paths.availableDiskSpace - RESERVE, 2_147_483_647);
      if (free <= 0 || !ready || !canShow || !cameraRef.current) {
        setFailed(true);
        return;
      }
      setDuration(0);
      setStage('recording');
      const started = nowMs();
      const take = await cameraRef.current.recordAsync({ maxFileSize: free });
      if (!take || !archive.current()) {
        setFailed(true);
        return;
      }
      await save({ uri: take.uri, started });
    } catch {
      setFailed(true);
    } finally {
      setStage('ready');
      busy.current = false;
    }
  };

  const controls = () => {
    if (!permission?.granted && !pending) {
      const blocked = permission?.canAskAgain === false;
      return (
        <>
          <Text variant="body">{t('attempts.cameraNotice')}</Text>
          <Button
            title={blocked ? common('ariaLabels.settings') : t('attempts.allowCamera')}
            disabled={!permission}
            onPress={() => {
              const permissionAction = blocked ? openAppSettings() : request();
              void permissionAction.catch(() => setFailed(true));
            }}
          />
        </>
      );
    }
    if (shooting) {
      return <Button title={t('attempts.stop')} size="large" role="destructive" onPress={stop} testID="stop-take" />;
    }
    const record = saved > 0 ? t('attempts.again') : t('attempts.record');
    return (
      <>
        <Button
          title={pending ? common('actions.retry') : record}
          loading={stage === 'saving'}
          disabled={stage !== 'ready' || (!pending && !ready)}
          onPress={() => void start()}
          size="large"
          testID="start-take"
        />
        {stage === 'ready' && !pending ? (
          <Button
            title={t('attempts.flip')}
            variant="text"
            onPress={() => {
              setReady(false);
              setFailed(false);
              setFront((current) => !current);
            }}
          />
        ) : null}
      </>
    );
  };

  const status = shooting
    ? t('attempts.filming', { time: formatClock(duration) })
    : t('attempts.saved', { number: saved });
  return (
    <View style={styles.fill}>
      <SheetTopBar
        title={project.climbName}
        subtitle={t('compare.angle', { angle: project.angle })}
        leading={{ kind: 'back', onPress: requestClose, disabled: stage !== 'ready' }}
      />
      {canShow ? (
        <PostHogMaskView style={styles.fill}>
          <CameraView
            key={String(front)}
            ref={cameraRef}
            style={StyleSheet.absoluteFill}
            facing={front ? 'front' : 'back'}
            mute
            mode="video"
            videoQuality="720p"
            mirror={false}
            onCameraReady={() => setReady(true)}
            onRecordingProgress={({ duration: seconds }) => setDuration(Math.floor(seconds))}
            onMountError={() => {
              setFailed(true);
              setReady(false);
            }}
          />
        </PostHogMaskView>
      ) : null}
      <ScrollView
        style={canShow ? styles.bounded : undefined}
        contentContainerStyle={styles.controls}
        alwaysBounceVertical={false}
      >
        <Text variant="headline" numeric accessibilityLiveRegion={shooting ? 'none' : 'polite'}>
          {status}
        </Text>
        {failed ? (
          <Text variant="body" accessibilityRole="alert" color={brandColors.error}>
            {t('attempts.cameraFailed')}
          </Text>
        ) : null}
        {controls()}
        <Text variant="subheadline" color={systemColors.secondaryLabel}>
          {t('attempts.silent')}
        </Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bounded: { flexGrow: 0, maxHeight: '48%' },
  controls: { padding: spacing[4], gap: spacing[2] },
});
