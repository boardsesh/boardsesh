import { useCallback, useRef, type ReactNode } from 'react';
import { StyleSheet, View, type ViewInstance } from 'react-native';
import { SIDES } from '@boardsesh/video-compare';
import { textStyles } from '../../theme/typography';
import { Text } from '../Text';
import { ClimbName, GradeLine } from '../video-editor/StickerWords';
import { CANVAS, MARK, SPLIT_STAGE, type ExportWords } from './export-plan';
import type { StandingPictures } from './make-shared-video';

// Drawn at half the size of the finished video. The phone's own text size stays out of it: this is a picture, so it
// also takes one type scale for both platforms, and not the theme's.
const HALF = 0.5;
const WHITE = '#FFFFFF';
/** Of the mark: faint enough to climb behind. */
const MARK_OPACITY = 0.5;
const SHADOW = {
  textShadowColor: 'rgba(0, 0, 0, 0.6)',
  textShadowOffset: { width: 0, height: 1 },
  textShadowRadius: 4,
};

/** Black, because the opacity of the mark halves it. Over a white wall it is all that shows of the letters. */
const MARK_SHADOW = { ...SHADOW, textShadowColor: '#000000' };
/** Room for that shadow. iOS cuts it off at the edge of the text's own box. */
const SHADOW_ROOM = { paddingHorizontal: 4, paddingVertical: 6, marginVertical: -6 };

type ShareArtProps = {
  words: ExportWords;
  /** Both are laid out. The phone may still have to draw them, and `takePicture` waits for that. */
  onStanding: (pictures: StandingPictures) => void;
};

/** The words and the mark of a shared comparison, beside the screen, to take pictures of. */
export function ShareArt({ words, onStanding }: ShareArtProps) {
  const wordsView = useRef<ViewInstance | null>(null);
  const markView = useRef<ViewInstance | null>(null);
  const laid = useRef(0);
  const onLayout = useCallback(() => {
    laid.current += 1;
    if (laid.current === 2) {
      onStanding({ words: wordsView, mark: markView });
    }
  }, [onStanding]);
  const { mode, title, subtitle, names, isStacked, handle } = words;
  const isSplit = mode === 'split';
  return (
    <View
      style={styles.beside}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View ref={wordsView} collapsable={false} onLayout={onLayout} style={styles.canvas}>
        <View style={isSplit ? styles.above : styles.over}>
          <ClimbName name={title} style={[styles.title, isSplit ? null : SHADOW]} />
          <GradeLine line={subtitle} style={[styles.line, isSplit ? null : SHADOW]} />
        </View>
        {isSplit ? (
          <View style={[styles.below, isStacked ? styles.stacked : null]}>
            {SIDES.map((side) => (
              <Name key={side} isAlone={isStacked}>
                {names[side]}
              </Name>
            ))}
          </View>
        ) : null}
      </View>
      <View
        ref={markView}
        collapsable={false}
        onLayout={onLayout}
        style={[styles.mark, { height: (handle ? MARK.withHandle : MARK.height) * HALF }]}
      >
        <Mark handle={handle} />
      </View>
    </View>
  );
}

/** What the mark's picture shows. */
export const Mark = ({ handle }: Pick<ExportWords, 'handle'>) => (
  // Not on the view that the picture is taken of: iOS leaves out what that one itself has, and Android doesn't.
  // Android fades the letters and their shadow one by one without the prop, and white turns grey over the shadow.
  <View style={styles.faint} needsOffscreenAlphaCompositing>
    <Line style={styles.wordmark}>Boardsesh</Line>
    {handle ? <Line style={styles.handle}>{`@${handle}`}</Line> : null}
  </View>
);

const Line = ({ children, style }: { children: string; style: typeof styles.handle | typeof styles.wordmark }) => (
  <Text
    allowFontScaling={false}
    numberOfLines={1}
    adjustsFontSizeToFit
    minimumFontScale={0.4}
    color={WHITE}
    style={[MARK_SHADOW, SHADOW_ROOM, style]}
  >
    {children}
  </Text>
);

const Name = ({ children, isAlone }: { children: ReactNode; isAlone: boolean }) => (
  <Text allowFontScaling={false} numberOfLines={1} color={WHITE} style={[styles.name, isAlone ? null : styles.half]}>
    {children}
  </Text>
);

const TOP = SPLIT_STAGE.top * HALF;
const BOTTOM = (SPLIT_STAGE.top + SPLIT_STAGE.height) * HALF;

const styles = StyleSheet.create({
  beside: { position: 'absolute', left: -10_000, top: 0 },
  canvas: { width: CANVAS.width * HALF, height: CANVAS.height * HALF },
  above: { height: TOP, justifyContent: 'flex-end', gap: 2, paddingHorizontal: 24, paddingBottom: 14 },
  /** Below what Reels draws at the top. */
  over: { position: 'absolute', left: 0, right: 0, top: CANVAS.height * HALF * 0.13, gap: 2, paddingHorizontal: 24 },
  title: { ...textStyles.title1, fontWeight: '700', textAlign: 'center' },
  line: { ...textStyles.title3, fontWeight: '600', textAlign: 'center' },
  below: { position: 'absolute', left: 0, right: 0, top: BOTTOM, paddingTop: 14, flexDirection: 'row' },
  stacked: { flexDirection: 'column', gap: 4 },
  name: { ...textStyles.headline, fontWeight: '600', textAlign: 'center', paddingHorizontal: 12 },
  half: { flex: 1 },
  mark: { width: MARK.width * HALF, marginTop: 8 },
  faint: { flex: 1, justifyContent: 'center', opacity: MARK_OPACITY },
  wordmark: { ...textStyles.title3, lineHeight: 22, fontWeight: '800', letterSpacing: -0.8, textAlign: 'center' },
  handle: {
    ...textStyles.caption1,
    lineHeight: 14,
    fontWeight: '600',
    textAlign: 'center',
    // Around strokes this thin a wide shadow is too pale to see.
    textShadowOffset: { width: 0, height: 0.5 },
    textShadowRadius: 2,
  },
});
