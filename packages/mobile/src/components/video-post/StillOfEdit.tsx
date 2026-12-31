import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import { Image } from 'expo-image';
import type { VideoThumbnail } from 'expo-video';
import { PostHogMaskView } from 'posthog-react-native';
import type { VideoEdit } from '@boardsesh/video-edit';
import { readStill } from '../../lib/climb-videos/own-still';
import { Icon } from '../Icon';
import { storyColors } from '../story-player/story-palette';

/** The frame that climbers will see first of a video that is about to be posted. Session replay never sees it. */
export function StillOfEdit({ uri, edit }: { uri: string; edit: VideoEdit }) {
  const [still, setStill] = useState<VideoThumbnail | null>(null);
  useEffect(() => {
    let isHere = true;
    readStill({ uri, edit }).then(
      (read) => {
        if (isHere) {
          setStill(read);
        }
      },
      // The row says which climb it is without its picture.
      () => {},
    );
    return () => {
      isHere = false;
    };
  }, [uri, edit]);
  const { focusX = 0.5, focusY = 0.5 } = edit.layout ?? {};
  return (
    <PostHogMaskView style={styles.frame}>
      {still ? (
        <Image
          source={still}
          cachePolicy="none"
          contentFit="cover"
          contentPosition={{ left: `${focusX * 100}%`, top: `${focusY * 100}%` }}
          style={StyleSheet.absoluteFill}
        />
      ) : (
        <Icon name="video" size={20} color={storyColors.secondaryLabel} />
      )}
    </PostHogMaskView>
  );
}

const styles = StyleSheet.create({
  frame: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: storyColors.quiet,
  },
});
