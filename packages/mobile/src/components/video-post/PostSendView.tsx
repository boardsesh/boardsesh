import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { ReadableColumn } from '../ReadableColumn';
import { SheetTopBar, type SheetTopBarLeading } from '../SheetTopBar';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import type { EditPlayback } from './edit-playback';
import { PostBar } from './PostBar';
import { PostTools, type PostMenu } from './PostTools';
import { usePageTop } from './use-page-top';
import type { VideoEditor } from './use-video-edit';

/** One line about what is wrong, with a way to put it right when there is one. */
export type PostNotice = { words: string; onPress: (() => void) | null };

export type PostSendViewProps = {
  /** "1 of 2", or the climb of a video on its own. */
  title: string;
  /** Its climb with the grade and the angle. */
  caption: string;
  /** Which video this is, for its menu. */
  videoKey: string;
  clipMs: number;
  editor: VideoEditor;
  playback: EditPlayback;
  video: ReactNode;
  stills: (width: number) => ReactNode;
  /** Right under the bar: what they did just now, with the way back. */
  above?: ReactNode;
  notice: PostNotice | null;
  onCrop: (() => void) | null;
  needsCrop: boolean;
  /** Longer than a post can be, and they haven't picked the part. */
  needsTrim: boolean;
  /** They tried to go on with it. */
  isStripMarked: boolean;
  menu: PostMenu;
  /** It was filed as a send for them, so going on is their word that it is one. */
  isFiledForThem: boolean;
  /** They said so already. */
  isAnswered: boolean;
  leading: Pick<SheetTopBarLeading, 'kind' | 'onPress'>;
  /** Nothing can be changed meanwhile. */
  isBusy: boolean;
  canGoOn: boolean;
  onNext: () => void;
};

/** One look at a video before it is posted. The video has all the room there is, and one button goes on. */
export function PostSendView({
  title,
  caption,
  videoKey,
  clipMs,
  editor,
  playback,
  video,
  stills,
  above,
  notice,
  onCrop,
  needsCrop,
  needsTrim,
  isStripMarked,
  menu,
  isFiledForThem,
  isAnswered,
  leading,
  isBusy,
  canGoOn,
  onNext,
}: PostSendViewProps) {
  const { t } = useTranslation('video');
  const paddingTop = usePageTop();
  const asks = isFiledForThem && !isAnswered;
  const words = (
    <ReadableColumn style={styles.words}>
      {notice ? <Notice {...notice} /> : null}
      <View
        style={styles.line}
        accessible
        accessibilityLabel={isFiledForThem ? `${caption}, ${t('sendBatch.filed')}` : caption}
        testID="post-caption"
      >
        {isFiledForThem ? (
          <View testID="post-filed">
            <Icon name="changelog" size={14} color={storyColors.label} />
          </View>
        ) : null}
        <Text
          variant="subheadline"
          emphasized
          color={storyColors.label}
          maxFontSizeMultiplier={LARGEST}
          style={styles.climb}
        >
          {caption}
        </Text>
      </View>
    </ReadableColumn>
  );
  return (
    <View style={[styles.page, { paddingTop }]}>
      <SheetTopBar title={title} leading={{ ...leading, disabled: isBusy }} />
      {above}
      <View style={styles.video} testID="post-video">
        {video}
      </View>
      {words}
      <ReadableColumn style={styles.tools} pointerEvents={isBusy ? 'none' : 'auto'}>
        <PostTools
          clipMs={clipMs}
          editor={editor}
          playback={playback}
          stills={stills}
          onCrop={onCrop}
          needsCrop={needsCrop}
          isStripMarked={isStripMarked}
          menu={menu}
          menuKey={videoKey}
        />
        {needsTrim ? (
          <Text
            variant="footnote"
            maxFontSizeMultiplier={LARGEST}
            emphasized={isStripMarked}
            color={isStripMarked ? storyColors.label : storyColors.secondaryLabel}
            style={styles.centred}
          >
            {t('post.long')}
          </Text>
        ) : null}
      </ReadableColumn>
      <PostBar
        page={videoKey}
        step={JSON.stringify([asks, isStripMarked])}
        note={
          asks ? (
            <Text
              variant="footnote"
              color={storyColors.secondaryLabel}
              maxFontSizeMultiplier={LARGEST}
              style={styles.question}
            >
              {t('sendBatch.filedAsk')}
            </Text>
          ) : null
        }
        title={asks ? t('sendBatch.mySend') : t('yours.next')}
        onPress={onNext}
        isDisabled={isBusy || !canGoOn}
        testID="post-next"
      />
    </View>
  );
}

function Notice({ words, onPress }: PostNotice) {
  const content = (
    <>
      <Icon name="warning" size={16} color={storyColors.label} />
      <Text
        variant="subheadline"
        color={storyColors.label}
        maxFontSizeMultiplier={LARGEST}
        style={styles.climb}
        accessibilityRole="alert"
      >
        {words}
      </Text>
    </>
  );
  return onPress ? (
    <PressableSurface
      onPress={onPress}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={words}
      style={[styles.line, styles.target]}
      testID="post-notice"
    >
      {content}
    </PressableSurface>
  ) : (
    <View style={styles.line} testID="post-notice">
      {content}
    </View>
  );
}

/**
 * How far the words of this page grow. Nothing on it scrolls, so the grade is always in sight, and with a long name
 * at the largest sizes there would be no video left above it.
 */
const LARGEST = 2;

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: storyColors.ground },
  video: { flex: 1, paddingTop: spacing[2] },
  words: { paddingHorizontal: spacing[4], paddingTop: spacing[3], gap: spacing[1] },
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing[1] },
  target: { minHeight: 44 },
  climb: { flexShrink: 1, textAlign: 'center' },
  tools: { paddingHorizontal: spacing[3], paddingTop: spacing[3], gap: spacing[1] },
  centred: { textAlign: 'center' },
  question: { flex: 1, textAlign: 'center', paddingBottom: spacing[2] },
});
