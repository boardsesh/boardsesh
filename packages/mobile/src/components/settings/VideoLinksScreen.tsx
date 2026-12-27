// Tester-only: measures links to videos in the phone's own library (see lib/video-links/timings.ts). Climbers
// get nothing from it. All copy is hardcoded English, matching the other dev screens.
import { useRef, useState } from 'react';
import { ActivityIndicator, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Redirect, useIsFocused } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import * as Device from 'expo-device';
import { useVideoPlayer, VideoView } from 'expo-video';
import { PostHogMaskView } from 'posthog-react-native';
import { useProfile } from '../../lib/graphql/hooks';
import { useLinkTimings } from '../../lib/video-links/use-link-timings';
import { canMeasureFinishes } from '../../lib/video-links/measure-finishes';
import { FinishCheck } from './FinishCheck';
import { useTheme } from '../../providers/theme-provider';
import { Button } from '../Button';
import { SectionHeader } from '../SectionHeader';
import { Text } from '../Text';

function TimedVideo({ uri, name, say }: { uri: string; name: string; say: (line: string) => void }) {
  const mountedAt = useRef(performance.now());
  const hasShown = useRef(false);
  const player = useVideoPlayer(uri, (made) => {
    made.muted = true;
    made.play();
  });
  return (
    <PostHogMaskView style={styles.video}>
      <VideoView
        player={player}
        style={styles.video}
        contentFit="contain"
        onFirstFrameRender={() => {
          if (!hasShown.current) {
            hasShown.current = true;
            say(`${name}: first frame after ${Math.round(performance.now() - mountedAt.current)} ms`);
          }
        }}
      />
    </PostHogMaskView>
  );
}

function Actions({ isBusy, actions }: { isBusy: boolean; actions: [title: string, onPress: () => void][] }) {
  return (
    <View style={styles.actions}>
      {actions.map(([title, onPress]) => (
        <Button key={title} title={title} variant="tonal" size="small" disabled={isBusy} onPress={onPress} />
      ))}
    </View>
  );
}

function LinkTimings() {
  const { systemColors, spacing } = useTheme();
  const timings = useLinkTimings();
  const [playing, setPlaying] = useState(0);
  const [testingFinishes, setTestingFinishes] = useState(false);
  const focused = useIsFocused();
  const { lines, videos, opened, isBusy, say } = timings;
  const about = `${Device.modelName ?? 'Unknown phone'}, ${Platform.OS} ${Device.osVersion ?? ''}`;

  const startOver = (work: () => Promise<void>) => () => {
    setPlaying(0);
    void work();
  };

  if (testingFinishes) {
    return focused ? <FinishCheck back={() => setTestingFinishes(false)} /> : null;
  }

  return (
    <ScrollView
      style={{ backgroundColor: systemColors.groupedBackground }}
      contentContainerStyle={{ padding: spacing[4], gap: spacing[4] }}
    >
      <Text variant="footnote" color={systemColors.secondaryLabel}>
        Measures how fast videos open straight from your library. It only opens videos you pick here, sends nothing, and
        shows no names, dates or ids.
      </Text>

      {Platform.OS === 'ios' && canMeasureFinishes() ? (
        <Button
          title="Time finish checks"
          variant="tonal"
          disabled={isBusy}
          onPress={() => {
            setPlaying(0);
            timings.stop();
            setTestingFinishes(true);
          }}
        />
      ) : null}

      <SectionHeader title={`1. Link (${videos.length} linked)`} />
      <Actions
        isBusy={isBusy}
        actions={[
          ['Ask for access', startOver(timings.ask)],
          ['Pick videos', startOver(timings.pick)],
        ]}
      />

      <SectionHeader title={`2. Open the first two (${opened.length} open)`} />
      <Actions
        isBusy={isBusy}
        actions={[
          ['Open', startOver(() => timings.open(false))],
          ['Open with iCloud', startOver(() => timings.open(true))],
          ['Play', () => setPlaying((count) => count + 1)],
          ['Check facts', () => void timings.checkFacts()],
        ]}
      />
      {/* Not one of the actions above: it has to work while a video is on its way. */}
      <Button
        title="Stop and let go"
        variant="outlined"
        size="small"
        onPress={() => {
          setPlaying(0);
          timings.stop();
        }}
      />
      {playing > 0 && (
        <View style={styles.videos}>
          {opened.map(({ uri }, index) => (
            <TimedVideo key={`${playing}-${uri}`} uri={uri} name={`Play ${index + 1}`} say={say} />
          ))}
        </View>
      )}

      <SectionHeader title="3. Cut the first one" />
      <Actions
        isBusy={isBusy}
        actions={[
          ['Cut 60 s', () => void timings.cut(false)],
          ['Cut and save it to my library', () => void timings.cut(true)],
        ]}
      />

      <SectionHeader title="4. After a restart, an update or an edit" />
      <Actions isBusy={isBusy} actions={[['Look again', () => void timings.lookAgain()]]} />

      <SectionHeader title="5. On another device" />
      <Actions
        isBusy={isBusy}
        actions={[
          ['Copy shared ids', () => void timings.copySharedIds()],
          ['Find copied ids', () => void timings.findSharedIds()],
        ]}
      />

      <SectionHeader title="Results" />
      {isBusy && <ActivityIndicator />}
      <Text variant="footnote" color={systemColors.label} selectable>
        {[about, ...(timings.isAvailable ? lines : ['This build has no links to videos'])].join('\n')}
      </Text>
      <Actions
        isBusy={isBusy}
        actions={[
          ['Copy results', () => void Clipboard.setStringAsync([about, ...lines].join('\n'))],
          ['Clear everything here', startOver(timings.forget)],
        ]}
      />
    </ScrollView>
  );
}

export default function VideoLinksScreen() {
  const { systemColors } = useTheme();
  const { data: profile, isLoading } = useProfile();
  // Hiding the row is no guard: a deep link gets here directly.
  if (!__DEV__ && !profile?.isTester) {
    return isLoading ? (
      <View style={[styles.loading, { backgroundColor: systemColors.groupedBackground }]}>
        <ActivityIndicator />
      </View>
    ) : (
      <Redirect href="/settings" />
    );
  }
  return <LinkTimings key={profile?.id} />;
}

const styles = StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  videos: { flexDirection: 'row', gap: 8 },
  video: { flex: 1, height: 240 },
});
