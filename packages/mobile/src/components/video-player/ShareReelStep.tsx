import { useEffect } from 'react';
import { BackHandler } from 'react-native';
import { stickerChoiceOf, useFirstSticker } from '../../lib/video-edit/first-sticker';
import { PostPage } from '../video-post/PostPage';
import { ReelRows, useReelShareAction } from '../video-post/ReelRows';
import { useReelRows } from '../video-post/use-reel-rows';
import type { ReelSource } from '../video-post/use-reel-share';

type ShareReelStepProps = ReelSource & { onBack: () => void };

/** Share to Reels for a video that is already here: the second half of posting one, over the player. */
export function ShareReelStep({ onBack, ...source }: ShareReelStepProps) {
  const { rows, sheet } = useReelRows({ ...source, startsWith: stickerChoiceOf(useFirstSticker()) });
  const share = useReelShareAction(rows.reel);
  useEffect(() => {
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => listener.remove();
  }, [onBack]);
  return (
    <>
      <PostPage bar={{ title: source.target.climb.name, leading: { kind: 'back', onPress: onBack }, trailing: share }}>
        <ReelRows {...rows} />
      </PostPage>
      {sheet}
    </>
  );
}
