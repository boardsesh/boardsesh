import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { Audience } from './audience';
import { GettingNote } from './GettingNote';
import { AudienceRow, usePostHeading } from './PostAudience';
import { PostPage } from './PostPage';
import { useGettingWords } from './use-getting-words';
import type { VideoPostTarget } from './video-post-target';

type GettingVideoProps = {
  target: VideoPostTarget;
  audience: Audience;
  /** The phone is still busy with the video before this one, and its picker opens after that. */
  isLastOne: boolean;
  onCancel: () => void;
};

/** The Post screen before its video is there: the same page, with what the phone is doing where the video goes. */
export function GettingVideo({ target, audience, isLastOne, onCancel }: GettingVideoProps) {
  const { t } = useTranslation('video');
  const heading = usePostHeading({ target, audience });
  const { line, why } = useGettingWords();
  return (
    <PostPage
      bar={{
        ...heading,
        leading: { kind: 'cancel', onPress: onCancel },
        trailing: { kind: 'send', label: t('post.post'), prominent: true, disabled: true, onPress: () => {} },
      }}
    >
      <View style={styles.room}>
        {isLastOne ? (
          <GettingNote line={t('post.gettingLast')} why={t('post.gettingLastThen')} />
        ) : (
          <GettingNote line={line} why={why} />
        )}
      </View>
      <AudienceRow target={target} audience={audience} />
    </PostPage>
  );
}

const styles = StyleSheet.create({
  // Where the video goes, and as tall as the words need with large text.
  room: { flexGrow: 1, flexShrink: 0 },
});
