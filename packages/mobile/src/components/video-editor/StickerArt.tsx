import { memo, useEffect, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type TextStyle } from 'react-native';
import type { Sticker, TextLook } from '@boardsesh/video-edit';
import { HighlightBoardThumbnail } from '../highlight-share/HighlightBoardThumbnail';
import { Icon } from '../Icon';
import { storyColors } from '../story-player/story-palette';
import { textStyles } from '../../theme/typography';
import { Text } from '../Text';
import type { StickerClimb } from './sticker-climb';
import { useStickerNames } from './use-sticker-names';

// Drawn in points of the design frame, 540 wide, and made to fit from the outside. The phone's own text
// size stays out of it: this is a picture, and it has to look the same on every phone it is watched on. That is
// also why it takes one type scale for both platforms, and not the theme's.

const SCRIM = 'rgba(0, 0, 0, 0.6)';
/** Darker, so the wall in the video doesn't show between the holds. */
const BOARD_GROUND = 'rgba(0, 0, 0, 0.85)';
/** Behind and on top of what the climber wrote. */
export const TEXT_LOOK: Record<TextLook, { ground: string; ink: string }> = {
  white: { ground: SCRIM, ink: '#FFFFFF' },
  black: { ground: '#FFFFFF', ink: '#000000' },
  violet: { ground: storyColors.fill, ink: storyColors.onFill },
};
const ART = { width: 132, height: 148 };
/** An emoji is a sticker by itself, so it is this much bigger than the words. */
const EMOJI_SCALE = 2.5;

type StickerArtProps = {
  sticker: Sticker;
  climb: StickerClimb;
  /** Everything in it is on the screen. Only the board has to wait, for its pictures. */
  onShown?: () => void;
  onFailed?: () => void;
};

/** One sticker the way it looks on the video. The editor shows it, and the exporter takes a picture of it. */
export const StickerArt = memo(function StickerArt({ sticker, climb, onShown, onFailed }: StickerArtProps) {
  const { kinds, sentIn } = useStickerNames();
  const waits = sticker.kind === 'board';
  useEffect(() => {
    if (!waits) {
      onShown?.();
    }
  }, [waits, onShown]);
  switch (sticker.kind) {
    case 'board':
      return climb.board ? (
        <View style={styles.board}>
          <Name name={climb.name} style={styles.boardName} />
          <HighlightBoardThumbnail
            target={climb.board.highlight}
            frames={climb.board.frames}
            size={ART}
            onArtDisplayed={onShown}
            onArtError={onFailed}
          />
          <Line line={climb.line} style={styles.boardLine} />
        </View>
      ) : null;
    case 'nameGrade':
      return (
        <View style={styles.nameGrade}>
          <Name name={climb.name} style={styles.name} />
          <Line line={climb.line} style={styles.line} />
        </View>
      );
    case 'flash':
      return <Result icon={<Glyph name="flash.fill" />} words={kinds.flash} />;
    case 'send':
      return <Result icon={<Glyph name="check.small" />} words={kinds.send} />;
    case 'attempts':
      return <Result words={sentIn(sticker.content.tries)} />;
    case 'emoji':
      return (
        <Text allowFontScaling={false} style={styles.emoji}>
          {sticker.content.emoji}
        </Text>
      );
    case 'text': {
      const { ground, ink } = TEXT_LOOK[sticker.content.look];
      return (
        <View style={[styles.words, { backgroundColor: ground }]}>
          <Text allowFontScaling={false} color={ink} style={styles.wordsText}>
            {sticker.content.text}
          </Text>
        </View>
      );
    }
  }
});

type WordsProps = { style: StyleProp<TextStyle> };

/** Two lines, and smaller letters for what doesn't fit in those. */
const Name = ({ name, style }: WordsProps & { name: string }) => (
  <Text
    allowFontScaling={false}
    numberOfLines={2}
    adjustsFontSizeToFit
    minimumFontScale={0.4}
    color="#FFFFFF"
    style={style}
  >
    {name}
  </Text>
);

/** "V3 · 40°" on a line of its own. It gets smaller before a grade would be cut. */
const Line = ({ line, style }: WordsProps & { line: string | null }) =>
  line ? (
    <Text
      allowFontScaling={false}
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={0.4}
      color="#FFFFFF"
      style={style}
    >
      {line}
    </Text>
  ) : null;

const Glyph = ({ name }: { name: 'flash.fill' | 'check.small' }) => (
  <Icon name={name} size={30} weight="bold" color={storyColors.onFill} maxFontSizeMultiplier={1} />
);

const Result = ({ icon, words }: { icon?: ReactNode; words: string }) => (
  <View style={styles.result}>
    {icon}
    <Text allowFontScaling={false} color={storyColors.onFill} style={styles.resultWords}>
      {words}
    </Text>
  </View>
);

const styles = StyleSheet.create({
  board: { width: 168, alignItems: 'center', gap: 8, padding: 12, borderRadius: 20, backgroundColor: BOARD_GROUND },
  boardName: { ...textStyles.title3, width: '100%', textAlign: 'center' },
  boardLine: { ...textStyles.title2, width: '100%', textAlign: 'center' },
  nameGrade: {
    maxWidth: 440,
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 24,
    paddingVertical: 16,
    borderRadius: 24,
    backgroundColor: SCRIM,
  },
  name: { ...textStyles.largeTitle, textAlign: 'center' },
  line: { ...textStyles.title1, textAlign: 'center' },
  result: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: 22,
    backgroundColor: storyColors.fill,
  },
  resultWords: textStyles.largeTitle,
  emoji: {
    fontSize: textStyles.largeTitle.fontSize * EMOJI_SCALE,
    lineHeight: textStyles.largeTitle.lineHeight * EMOJI_SCALE,
  },
  words: { maxWidth: 460, paddingHorizontal: 20, paddingVertical: 12, borderRadius: 20 },
  wordsText: { ...textStyles.largeTitle, textAlign: 'center' },
});
