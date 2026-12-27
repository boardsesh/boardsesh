import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { NarrowPhone } from '../../dev/stories/NarrowPhone';
import type { ComponentStory, StoryModule } from '../../dev/stories/types';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { SessionVideosOffer } from './SessionVideos';

// The row on a session, as it is on the recap and on the page of a session. Only the library behind it is missing.

const noop = () => {};
type Shown = { waiting?: number; saved?: number; hasLogs?: boolean; isOffline?: boolean };

function Ground({ children }: { children: ReactNode }) {
  const { surfaces } = useTheme();
  return (
    <NarrowPhone>
      <View style={[styles.ground, { backgroundColor: surfaces.grouped.page }]}>{children}</View>
    </NarrowPhone>
  );
}

function Row({ waiting = 0, saved = 0, hasLogs = true, isOffline = false }: Shown) {
  const { t } = useTranslation('video');
  const post = (
    <View style={styles.post}>
      <Button variant="tonal" title={t('sendBatch.choose')} onPress={noop} ignoreContainerSafeArea />
    </View>
  );
  return (
    <SessionVideosOffer
      waiting={waiting}
      saved={saved}
      hasLogs={hasLogs}
      isOffline={isOffline}
      open={() => noop}
      onSeeSaved={noop}
      postAction={saved ? post : null}
    />
  );
}

const row = (name: string, shown: Shown): ComponentStory => ({
  name,
  layout: 'fullscreen',
  render: () => (
    <Ground>
      <Row {...shown} />
    </Ground>
  ),
});

const stories: StoryModule = {
  title: 'Beta videos / Videos of a session',
  stories: {
    none: row('Nothing yet', {}),
    saved: row('Videos saved', { saved: 12 }),
    savedOffline: row('Videos saved, without a connection', { saved: 12, isOffline: true }),
    waiting: row('Videos waiting to be sorted', { waiting: 8, saved: 4 }),
  },
};
export default stories;

const styles = StyleSheet.create({
  ground: { flex: 1, paddingTop: 96, paddingHorizontal: spacing[4] },
  post: { marginTop: spacing[2] },
});
