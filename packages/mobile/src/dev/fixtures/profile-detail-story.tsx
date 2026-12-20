// A Profile detail screen for stories, under the same opaque native header the pushed route sets
// (ProfileDetailRoute), so the title wraps and scales as it does in the app. Props only: every number
// comes from `buildProfileSummary` over tick-fact fixtures (profile-summary-data.ts).
import { Stack } from 'expo-router';
import { StyleSheet } from 'react-native';
import { ProfileDetailView } from '../../components/profile/detail/ProfileDetailView';
import { useDetailTitle } from '../../components/profile/detail/use-detail-title';
import { ReadableColumn } from '../../components/ReadableColumn';
import type { ProfileSummaryDetailKind } from '../../lib/profile-summary/detail-route';
import type { StoryRenderControls } from '../stories/types';
import { useStoryBottomInset } from '../stories/use-story-bottom-inset';
import { PROFILE_STORY_TODAY } from './profile-summary-facts';
import type { ProfileStoryFixture } from './profile-summary-data';
import { useReadyThumbnail } from './profile-summary-story';

// The grid shows two columns of two rows before the fold.
const VISIBLE_CARDS = 4;
const noop = () => {};

export function ProfileDetailStory({
  kind,
  fixture,
  onReady,
  onError,
}: { kind: ProfileSummaryDetailKind; fixture: ProfileStoryFixture } & StoryRenderControls) {
  const bottomInset = useStoryBottomInset();
  const title = useDetailTitle(kind);
  const paintsArt = kind === 'top-sends';
  const Thumbnail = useReadyThumbnail(paintsArt ? Math.min(fixture.topSends.length, VISIBLE_CARDS) : 0, {
    onReady,
    onError,
  });
  return (
    <>
      <Stack.Screen options={{ headerShown: true, headerTransparent: false, headerBlurEffect: undefined, title }} />
      <ReadableColumn style={styles.fill}>
        <ProfileDetailView
          kind={kind}
          summary={fixture.summary}
          topSends={fixture.topSends}
          perspective={fixture.perspective}
          name={fixture.identityName}
          today={PROFILE_STORY_TODAY}
          onOpenTopSend={noop}
          onOpenMonth={fixture.perspective === 'self' ? noop : undefined}
          Thumbnail={Thumbnail}
          bottomInset={bottomInset}
        />
      </ReadableColumn>
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
