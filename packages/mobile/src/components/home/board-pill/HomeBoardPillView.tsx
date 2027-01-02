import { useContext, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useNativeGlass } from '../../../hooks/use-native-glass';
import type { BoardArtReadiness } from '../../../lib/board-render/ready-board-art';
import { useTheme } from '../../../providers/theme-provider';
import { glassSize } from '../../../theme/layout';
import { shadows, spacing } from '../../../theme/tokens';
import { CHROME_LABEL_MAX_FONT_SCALE } from '../../../theme/typography';
import { selectByVariant } from '../../../theme/variants';
import { BoardThumbnail, type BoardThumbnailBoard } from '../../boards/BoardThumbnail';
import { NativeHeaderActionContext, NativeTitleMaxWidthContext } from '../../chrome/native-header-action-context';
import { GlassSurface } from '../../GlassSurface';
import { Icon } from '../../Icon';
import type { IconName } from '../../icon-map';
import { LargeContentViewer } from '../../LargeContentViewer';
import { PressableSurface } from '../../PressableSurface';
import { Text } from '../../Text';
import { useHomeBoardPillCopy, type HomeBoardPillCopy, type HomeBoardPillState } from './use-home-board-pill-copy';

/** As tall as UIKit's own 44pt bar items, so the whole pill is the touch target. */
export const HOME_BOARD_PILL_HEIGHT = glassSize.capsule;
/** Android's smallest touch target, in its 64dp bar. */
const MATERIAL_PILL_HEIGHT = 48;
/** Never a banner, however wide the bar. */
const MAX_WIDTH = 280;
/** Between the picture and the pill's edge, all the way round. */
const ART_INSET = spacing[1];
/** Under this much room the angle would not fit at the largest text, so the pill is the picture and the caret. */
const COMPACT_BELOW = 112;
const CARET_SIZE = 14;
/** In the picture's place when there is no board to draw. */
const GLYPHS = { loading: null, failed: 'refresh', noBoard: 'boards', board: 'boards' } as const;

export function homeBoardPillIsCompact(slotWidth: number | undefined): boolean {
  return slotWidth !== undefined && slotWidth < COMPACT_BELOW;
}

export type HomeBoardPillViewProps = {
  state: HomeBoardPillState;
  /** The board to draw. Only read with a board. */
  board: BoardThumbnailBoard | null;
  /** The board sheet is open: the caret points up. */
  isExpanded?: boolean;
  onPress: () => void;
  onArtReadinessChange?: (readiness: BoardArtReadiness) => void;
};

/**
 * A round window onto the board, its name with a caret, then "gym · angle". The
 * gym shortens first, then the name; the angle never does. `NativeTitleMaxWidthContext`
 * says how much room there is: UIKit's title slot, or what the bar around it measured.
 */
export function HomeBoardPillView({
  state,
  board,
  isExpanded = false,
  onPress,
  onArtReadinessChange,
}: HomeBoardPillViewProps) {
  const { variant, systemColors } = useTheme();
  const nativeHeader = useContext(NativeHeaderActionContext);
  // UIKit shades the page under each picture in its bar, and the tiles start right there. One inside the glass is part
  // of the glass.
  const artInGlass = useNativeGlass() && nativeHeader;
  const isCompact = homeBoardPillIsCompact(useContext(NativeTitleMaxWidthContext));
  const copy = useHomeBoardPillCopy(state);
  const height = selectByVariant(variant, { material: MATERIAL_PILL_HEIGHT, liquidGlass: HOME_BOARD_PILL_HEIGHT });
  const artSize = height - 2 * ART_INSET;
  const caret = state.kind === 'board' || state.kind === 'noBoard' ? <Caret isUp={isExpanded} /> : null;

  const renderArt = () => {
    if (state.kind === 'board' && board) {
      return <BoardThumbnail board={board} size={artSize} shape="circle" onArtReadinessChange={onArtReadinessChange} />;
    }
    return <PillGlyph size={artSize} icon={GLYPHS[state.kind]} />;
  };
  const renderWords = () => {
    if (state.kind === 'loading') {
      return isCompact ? null : <LoadingLines />;
    }
    if (isCompact) {
      return caret;
    }
    return <PillWords copy={copy} caret={caret} onActivate={onPress} />;
  };
  const row = (
    <>
      {artInGlass ? <View style={{ width: artSize }} /> : renderArt()}
      {renderWords()}
    </>
  );
  const rowStyle = [styles.row, isCompact && styles.rowCompact];

  return (
    <PillSurface height={height} glassArt={artInGlass ? renderArt() : null}>
      {state.kind === 'loading' ? (
        <View accessible accessibilityLabel={copy.accessibilityLabel} style={rowStyle} testID="home-board-pill-loading">
          {row}
        </View>
      ) : (
        <PressableSurface
          onPress={onPress}
          // UIKit lays the title view out, and a scale on it would fight that.
          feedback={nativeHeader ? 'none' : 'opacity'}
          rippleColor={systemColors.label as string}
          accessibilityRole="button"
          accessibilityLabel={copy.accessibilityLabel}
          accessibilityHint={copy.accessibilityHint}
          // Only a board opens the sheet. "Find your board" opens a screen.
          accessibilityState={state.kind === 'board' ? { expanded: isExpanded } : undefined}
          style={rowStyle}
          testID="home-board-pill"
        >
          {row}
        </PressableSurface>
      )}
    </PillSurface>
  );
}

/** Glass on iOS 26, the white card of the tiles under it on Android and the web, opaque where glass is off. */
function PillSurface({
  height,
  glassArt,
  children,
}: {
  height: number;
  /** Drawn in the glass itself, at the leading edge. */
  glassArt: ReactNode;
  children: ReactNode;
}) {
  const { variant, systemColors } = useTheme();
  const nativeGlass = useNativeGlass();
  const radius = height / 2;
  // Material casts its own shadow. Glass draws its own edge; without it the pill takes the toolbar islands' hairline.
  const needsEdge = selectByVariant(variant, { material: false, liquidGlass: !nativeGlass });
  return (
    <View
      style={[
        styles.pill,
        { height, borderRadius: radius },
        needsEdge && shadows.sm,
        needsEdge && { borderWidth: StyleSheet.hairlineWidth, borderColor: systemColors.separator },
      ]}
    >
      <GlassSurface borderRadius={radius} style={StyleSheet.absoluteFill} pointerEvents="none" childrenInGlass>
        {glassArt ? <View style={styles.glassArt}>{glassArt}</View> : null}
      </GlassSurface>
      {/* Its own clip, so Android's ripple stays in the pill and the shadow outside it. */}
      <View style={[styles.clip, { borderRadius: radius }]}>{children}</View>
    </View>
  );
}

function PillWords({ copy, caret, onActivate }: { copy: HomeBoardPillCopy; caret: ReactNode; onActivate: () => void }) {
  const { systemColors } = useTheme();
  const { title, place, angle } = copy;
  return (
    <LargeContentViewer title={copy.accessibilityLabel} onActivate={onActivate} style={styles.words}>
      <View style={styles.line}>
        <Text
          variant="subheadline"
          emphasized
          color={systemColors.label}
          numberOfLines={1}
          maxFontSizeMultiplier={CHROME_LABEL_MAX_FONT_SCALE}
          style={styles.shrinks}
        >
          {title}
        </Text>
        {caret}
      </View>
      {place || angle ? (
        <View style={styles.detailLine}>
          {place ? (
            <PillDetail style={styles.shrinks} testID="home-board-pill-place">
              {place}
            </PillDetail>
          ) : null}
          {/* Its own text, so it never shortens. A browser drops a plain space at the start of one. */}
          {angle ? (
            <PillDetail style={styles.holds} testID="home-board-pill-angle">
              {place ? `\u00a0· ${angle}` : angle}
            </PillDetail>
          ) : null}
        </View>
      ) : null}
    </LargeContentViewer>
  );
}

function PillDetail({
  style,
  testID,
  children,
}: {
  style: typeof styles.shrinks | typeof styles.holds;
  testID: string;
  children: string;
}) {
  const { variant, systemColors } = useTheme();
  return (
    <Text
      variant={selectByVariant(variant, { material: 'footnote', liquidGlass: 'caption1' } as const)}
      color={systemColors.secondaryLabel}
      numberOfLines={1}
      maxFontSizeMultiplier={CHROME_LABEL_MAX_FONT_SCALE}
      style={style}
      testID={testID}
    >
      {children}
    </Text>
  );
}

/** Turned, never swapped: UIKit's title view keeps its size while the sheet moves over it. */
function Caret({ isUp }: { isUp: boolean }) {
  const { systemColors } = useTheme();
  return (
    <View style={isUp ? styles.turned : undefined}>
      <Icon name="chevron.down" size={CARET_SIZE} color={systemColors.secondaryLabel} maxFontSizeMultiplier={1} />
    </View>
  );
}

/** Where the board's picture is or will be. */
function PillGlyph({ size, icon }: { size: number; icon: IconName | null }) {
  const { systemColors } = useTheme();
  return (
    <View
      style={[styles.glyph, { width: size, height: size, borderRadius: size / 2, backgroundColor: systemColors.fill }]}
    >
      {icon ? <Icon name={icon} size={18} color={systemColors.label} maxFontSizeMultiplier={1} /> : null}
    </View>
  );
}

function LoadingLines() {
  const { systemColors } = useTheme();
  const color = { backgroundColor: systemColors.fill };
  return (
    <View style={styles.loadingLines}>
      <View style={[styles.loadingTitle, color]} />
      <View style={[styles.loadingDetail, color]} />
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    // A flex:1 pill has no width of its own in a UIKit navigation title view.
    flexShrink: 1,
    minWidth: 0,
    maxWidth: MAX_WIDTH,
  },
  clip: {
    flexShrink: 1,
    minWidth: 0,
    height: '100%',
    overflow: 'hidden',
  },
  glassArt: {
    position: 'absolute',
    top: ART_INSET,
    start: ART_INSET,
  },
  row: {
    flexShrink: 1,
    minWidth: 0,
    height: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingStart: ART_INSET,
    paddingEnd: spacing[3],
  },
  rowCompact: {
    gap: spacing[1],
    paddingEnd: spacing[2],
  },
  words: {
    flexShrink: 1,
    minWidth: 0,
    justifyContent: 'center',
  },
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
  },
  detailLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  turned: {
    transform: [{ rotate: '180deg' }],
  },
  shrinks: {
    flexShrink: 1,
    minWidth: 0,
  },
  holds: {
    flexShrink: 0,
  },
  glyph: {
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  loadingLines: {
    gap: spacing[1],
  },
  loadingTitle: {
    width: 88,
    height: 12,
    borderRadius: 6,
  },
  loadingDetail: {
    width: 64,
    height: 10,
    borderRadius: 5,
  },
});
