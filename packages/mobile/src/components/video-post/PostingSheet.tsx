import { useCallback, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { shownPost } from '../../lib/climb-videos/shown-video';
import { isOnItsWay } from '../../lib/video-post/posting-now';
import { type PostingClimb, useVideoPosts, videoPostActions } from '../../lib/video-post/use-video-posts';
import type { ManagedSheetHandle } from '../../providers/sheet-presentation-provider';
import { spacing } from '../../theme/tokens';
import { insetGroupedPosition } from '../InsetGroupedCell';
import { ModalSheet } from '../ModalSheet';
import { MEDIUM_LARGE_SNAP_POINTS } from '../sheet-snap-points';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';
import { KeepOpenNote } from './KeepOpenNote';
import { PostingVideo } from './PostingVideo';
import { useVideoRules } from './use-video-rules';

type PostingSheetProps = {
  project?: PostingClimb | null;
  visible: boolean;
  onClose: () => void;
  onFullyDismissed: () => void;
};

/** Every video that is on its way or didn't make it. One that goes up while they look at it says so and stays. */
export default function PostingSheet({ project = null, visible, onClose, onFullyDismissed }: PostingSheetProps) {
  const { t } = useTranslation('video');
  const posts = useVideoPosts(project);
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set());
  const unseen = posts.filter(({ id, status }) => status.kind !== 'live' && !seen.has(id));
  if (unseen.length > 0) {
    setSeen(new Set([...seen, ...unseen.map(({ id }) => id)]));
  }
  const videos = useMemo(
    () => posts.filter(({ id, status }) => status.kind !== 'live' || seen.has(id)).map((post) => shownPost(post)),
    [posts, seen],
  );
  const sheetRef = useRef<ManagedSheetHandle>(null);
  // The rules and the logs come up over this one. Its id is there by the time anyone can tap in it, and never changes.
  const [parentSheetId, setParentSheetId] = useState<string>();
  const nested = useMemo(() => ({ parentSheetId }), [parentSheetId]);
  const { ask, sheet: rules } = useVideoRules({ nested });
  // With the rules agreed to, the only thing that kept it from going up is out of the way.
  const nest = useCallback(() => setParentSheetId(sheetRef.current?.sheetId), []);
  const seeRules = useCallback(
    (id: string) => {
      nest();
      ask(() => void videoPostActions.tryAgain(id));
    },
    [ask, nest],
  );
  const isAnyOnItsWay = posts.some(isOnItsWay);
  const preparing = posts.filter(({ status }) => status.kind === 'preparing').length;
  const isAnyWrong = posts.some(({ status }) => status.kind === 'failed');
  return (
    <ModalSheet
      ref={sheetRef}
      visible={visible}
      snapPoints={MEDIUM_LARGE_SNAP_POINTS}
      androidContentSized
      onDisplaced={onClose}
      onClose={onClose}
      onRequestClose={onClose}
      onFullyDismissed={onFullyDismissed}
      scrollable
      header={
        <SheetTopBar
          title={isAnyWrong && !isAnyOnItsWay ? t('sent.failed') : t('sent.title')}
          leading={{ kind: 'close', onPress: onClose }}
        />
      }
    >
      <View style={styles.body}>
        {preparing > 0 ? <KeepOpenNote preparing={preparing} /> : null}
        {videos.map((video, index) => (
          <PostingVideo
            key={video.id}
            video={video}
            position={insetGroupedPosition(index, videos.length)}
            isActive={visible}
            onSeeRules={seeRules}
            nested={nested}
            onNest={nest}
          />
        ))}
        {videos.length === 0 ? <Text style={styles.nothing}>{t('postingNow.nothing')}</Text> : null}
      </View>
      {rules}
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingTop: spacing[3], paddingBottom: spacing[6] },
  nothing: { textAlign: 'center', paddingHorizontal: spacing[4], paddingTop: spacing[4] },
});
