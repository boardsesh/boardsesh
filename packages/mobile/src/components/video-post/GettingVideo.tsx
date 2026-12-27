import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { useClimbName } from '../attempts/use-climb-name';
import { climbLine } from '../video-compare/climb-line';
import { GettingNote } from './GettingNote';
import { PostPage } from './PostPage';
import { useGettingWords } from './use-getting-words';
import type { VideoPostTarget } from './video-post-target';

type GettingVideoProps = {
  target: VideoPostTarget;
  /** The phone is still busy with the video before this one, and its picker opens after that. */
  isLastOne: boolean;
  onCancel: () => void;
};

/** The Post screen before its video is there: the same page, with what the phone is doing where the video goes. */
export function GettingVideo({ target: { climb, difficulty }, isLastOne, onCancel }: GettingVideoProps) {
  const { t } = useTranslation('video');
  const nameOf = useClimbName();
  const { formatGrade } = useGradeFormat();
  const { line, why } = useGettingWords();
  return (
    <PostPage
      bar={{
        title: nameOf(climb.name),
        leading: { kind: 'cancel', onPress: onCancel },
        trailing: { kind: 'send', label: t('post.post'), prominent: true, disabled: true, onPress: () => {} },
      }}
      about={[climbLine({ ...climb, difficulty }, formatGrade, t)]}
    >
      <View style={styles.room}>
        {isLastOne ? (
          <GettingNote line={t('post.gettingLast')} why={t('post.gettingLastThen')} />
        ) : (
          <GettingNote line={line} why={why} />
        )}
      </View>
    </PostPage>
  );
}

const styles = StyleSheet.create({
  // Where the video goes, and as tall as the words need with large text.
  room: { flexGrow: 1, flexShrink: 0 },
});
