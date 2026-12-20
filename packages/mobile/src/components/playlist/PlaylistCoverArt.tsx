import { memo, useCallback, useMemo, useState } from 'react';
import { Image, Text as RNText, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import grainSource from '@boardsesh/frosted-bokeh/grain.png';
import { playlistCoverColors, type PlaylistMixKind } from '@boardsesh/playlist-covers';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import { LIST_RENDER_WIDTH_FLOOR } from '../climb-list-thumbnail-metrics';
import { iosSystemColors } from '../../theme/ios-colors';
import { borderRadius } from '../../theme/tokens';
import { useCoverBoardReady } from '../../lib/playlists/cover-board-ready';
import { coverClimbLights } from '../../lib/playlists/cover-climb-lights';
import {
  usePlaylistCoverGrade,
  type PlaylistCoverGrade,
  type PlaylistCoverGradeProps,
} from '../../lib/playlists/playlist-cover-grade';
import {
  playlistCoverRenderFromProps,
  type PlaylistCoverRender,
  type PlaylistCoverRenderProps,
} from '../../lib/playlists/playlist-cover-board';
import { decimalSeparatorFor, compactSaveCount, type PlaylistStampProps } from '../../lib/playlists/playlist-stamp';
import { coverBoardAspect, coverRenderBox } from './playlist-cover-layout';
import { coverStampGeometry, type CoverStampContent, type CoverStampGeometry } from './playlist-cover-stamp-layout';
import { PlaylistCoverStamp } from './PlaylistCoverStamp';
import {
  GRADE_COVER_SPECS,
  GRADE_TILE_CORNER_INSET,
  GRADE_TILE_LETTER_SPACING,
  GRADE_TILE_TEXT_WIDTH,
  KICKER_LETTER_SPACING,
  emojiLineHeight,
  kickerLineHeight,
  layoutGradeCoverWithMark,
  layoutGradeTile,
  rangeLetterSpacing,
  rangeLineHeight,
  type GradeCoverLayout,
  type GradeCoverPlate,
  type GradeCoverSpec,
  type GradeCoverSurface,
} from './playlist-grade-cover-layout';
import { PlaylistCover } from './PlaylistCover';
import { resolvePlaylistEmojiIcon } from './playlist-icon';

/** Where a cover is drawn: 160 and 104 cards, the 56 quick tile, the playlist screen's 240, the hero's band. */
export type PlaylistCoverArtSurface = 'card160' | 'card104' | 'tile56' | 'detail' | 'hero';

/** Each square surface's edge, in points. The hero fills its column at {@link HERO_COVER_HEIGHT}. */
const SURFACE_SIZE: Record<Exclude<PlaylistCoverArtSurface, 'hero'>, number> = {
  card160: 160,
  card104: 104,
  tile56: 56,
  detail: 240,
};
/** The hero's cover: as wide as its column, this tall. */
export const HERO_COVER_HEIGHT = 180;

export type PlaylistCoverArtProps = PlaylistCoverRenderProps &
  PlaylistCoverGradeProps &
  PlaylistStampProps & {
    /** The playlist's uuid (`smart:TYPE` for a smart list): a grey colour takes a palette colour picked by it. */
    coverId: string;
    /** The colour the climber picked. Tamed; never drawn as it is. Only a cover with no grades shows it. */
    color?: string | null;
    /** The playlist's emoji, top-right on a grade cover, in the middle of a colour cover. */
    icon?: string | null;
    /** A Boardsesh mix: no emoji on its grade cover (the caption names it); its kind's colour and emoji without grades. */
    mixKind?: PlaylistMixKind | null;
    surface: PlaylistCoverArtSurface;
    /** The hero's width; ignored elsewhere. 0 draws nothing until the column is measured. */
    width?: number;
    /** Overrides the corner radius (a quick tile's cover sits flush in its tile: 0). */
    cornerRadius?: number;
    /**
     * The cover climb is still loading: draw the ground and nothing on it, so the
     * type doesn't jump when the climb lands and the range makes room for it.
     */
    pending?: boolean;
    /**
     * The climb's render failed. Given, the caller owns the failure and moves on
     * to another climb; without it, the cover draws its grades without a climb.
     */
    onRenderError?: (climbUuid: string) => void;
    /**
     * Read the grades out ("Grades V3 to V10") where nothing next to the cover
     * says them: the playlist screen. Elsewhere the cover is hidden from the
     * screen reader, and the card's or tile's label carries the grades.
     */
    announceGrades?: boolean;
  };

/**
 * A playlist cover (Discover covers round 4, C6; round 5): a diagonal gradient
 * from the list's low grade colour to its high one, the board and the grade
 * range in big type top-left, and one climb from the list standing straight on
 * the bottom edge, its unlit holds dimmed and the gradient showing between
 * them. The plate never sits under the type, and nothing is drawn over the
 * climb. The stamp (who made it, how many saved it) sits bottom-left on the
 * gradient, clear of the plate. The 56pt quick tile shows the grades only.
 *
 * A list with no graded climb (or a smart list) keeps the colour cover
 * (`PlaylistCover`): its tamed colour and emoji. A graded list whose climb
 * cannot draw (none, a spray wall not on the phone, a failed render) shows its
 * grades without a plate. The same in light and dark mode: a cover is artwork;
 * the board on the plate follows the theme, as every render does.
 */
export const PlaylistCoverArt = memo(function PlaylistCoverArt({
  coverId,
  color,
  icon,
  mixKind,
  surface,
  width: heroWidth = 0,
  cornerRadius,
  pending = false,
  onRenderError,
  announceGrades = false,
  coverClimbUuid,
  coverFrames,
  coverBoardName,
  coverLayoutId,
  coverSizeId,
  coverSetIds,
  coverBoardType,
  coverGradeLow,
  coverGradeHigh,
  coverAngle,
  stampCreatorName,
  stampCreatorAvatarUrl,
  stampSaveCount,
}: PlaylistCoverArtProps) {
  const { t, i18n } = useTranslation('playlists');
  const language = i18n.language;
  const stampContent = useMemo<CoverStampContent | null>(() => {
    const face = Boolean(stampCreatorName);
    const countText = stampSaveCount ? compactSaveCount(stampSaveCount, decimalSeparatorFor(language)) : null;
    return face || countText ? { face, countText } : null;
  }, [stampCreatorName, stampSaveCount, language]);
  const grade = usePlaylistCoverGrade({ coverBoardType, coverGradeLow, coverGradeHigh, coverAngle });
  const render = useMemo(
    () =>
      playlistCoverRenderFromProps({
        coverClimbUuid,
        coverFrames,
        coverBoardName,
        coverLayoutId,
        coverSizeId,
        coverSetIds,
      }),
    [coverClimbUuid, coverFrames, coverBoardName, coverLayoutId, coverSizeId, coverSetIds],
  );
  const boardReady = useCoverBoardReady(coverBoardName, coverLayoutId, coverSizeId, coverSetIds);
  // A render that failed leaves the plate off for that climb only: a refetched
  // page with another cover climb tries again.
  const [failedClimbUuid, setFailedClimbUuid] = useState<string | null>(null);
  const handleArtError = useCallback(() => {
    if (onRenderError) {
      if (coverClimbUuid) {
        onRenderError(coverClimbUuid);
      }
    } else {
      setFailedClimbUuid(coverClimbUuid ?? null);
    }
  }, [coverClimbUuid, onRenderError]);

  const width = surface === 'hero' ? heroWidth : SURFACE_SIZE[surface];
  const height = surface === 'hero' ? HERO_COVER_HEIGHT : SURFACE_SIZE[surface];
  const radius = cornerRadius ?? (height >= 80 ? borderRadius.xl : borderRadius.lg);
  const frame = useMemo(() => ({ width, height, borderRadius: radius }), [width, height, radius]);
  const colors = useMemo(() => playlistCoverColors({ color, playlistId: coverId, mixKind }), [color, coverId, mixKind]);

  const stamp = useMemo(
    () => (stampContent ? coverStampGeometry(surface, stampContent, height) : null),
    [stampContent, surface, height],
  );
  const stampFace = useMemo(
    () => (stampCreatorName ? { name: stampCreatorName, avatarUrl: stampCreatorAvatarUrl ?? null } : null),
    [stampCreatorName, stampCreatorAvatarUrl],
  );

  if (width <= 0) {
    return null;
  }

  const accessibility =
    announceGrades && grade
      ? {
          accessible: true,
          accessibilityRole: 'image' as const,
          accessibilityLabel: gradeCoverAccessibilityLabel(grade, t),
        }
      : { accessible: false, importantForAccessibility: 'no-hide-descendants' as const };

  if (pending && !render) {
    return (
      <View style={[styles.cover, frame]} {...accessibility}>
        <GradeGround stops={grade?.stops ?? colors.gradient} />
      </View>
    );
  }

  if (!grade) {
    const colourCover = (
      <PlaylistCover
        coverId={coverId}
        color={color}
        icon={icon}
        mixKind={mixKind}
        size={height}
        width={width}
        cornerRadius={cornerRadius}
      />
    );
    if (!stamp) {
      return colourCover;
    }
    return (
      <View style={frame} {...accessibility}>
        {colourCover}
        <PlaylistCoverStamp geometry={stamp} face={stampFace} countText={stampContent?.countText ?? null} />
      </View>
    );
  }

  if (surface === 'tile56') {
    return (
      <View style={[styles.cover, frame]} {...accessibility}>
        <GradeGround stops={grade.stops} />
        <GradeTileType grade={grade} />
      </View>
    );
  }

  // A Boardsesh mix names itself in its caption; a climber's emoji rides top-right.
  const emoji = mixKind ? null : resolvePlaylistEmojiIcon(icon);
  const drawable = render && boardReady && failedClimbUuid !== render.climbUuid ? render : null;
  return (
    <View style={[styles.cover, frame]} {...accessibility}>
      <GradeGround stops={grade.stops} />
      <GradeCoverBody
        grade={grade}
        render={drawable}
        surface={surface}
        width={width}
        height={height}
        emoji={emoji}
        onArtError={handleArtError}
        stamp={stamp}
        stampFace={stampFace}
        stampCountText={stampContent?.countText ?? null}
      />
    </View>
  );
});

type Translate = (key: string, options: Record<string, string>) => string;

/** "Grades V3 to V10", or "Grade V4": what a screen reader says for a grade cover. */
export function gradeCoverAccessibilityLabel(grade: PlaylistCoverGrade, t: Translate): string {
  return grade.low === grade.high
    ? t('library.cover.grade', { grade: grade.low })
    : t('library.cover.grades', { low: grade.low, high: grade.high });
}

const GRADIENT_START = { x: 0, y: 0 };
const GRADIENT_END = { x: 1, y: 1 };
/** How strong the grain is over the ground. White keeps 4.5:1 through it. */
const GRAIN_OPACITY = 0.06;

/** The ground: the two stops corner to corner, and a soft grain so it reads as print, not a flat fill. */
export const GradeGround = memo(function GradeGround({ stops }: { stops: readonly [string, string] }) {
  return (
    <>
      <LinearGradient colors={stops} start={GRADIENT_START} end={GRADIENT_END} style={StyleSheet.absoluteFill} />
      <Image source={grainSource} resizeMode="repeat" style={styles.grain} />
    </>
  );
});

type GradeCoverBodyProps = {
  grade: PlaylistCoverGrade;
  render: PlaylistCoverRender | null;
  surface: GradeCoverSurface;
  width: number;
  height: number;
  emoji: string | null;
  onArtError: (error: unknown) => void;
  /** The stamp's frame, before the solver decides whether it stays. */
  stamp: CoverStampGeometry | null;
  stampFace: { name: string; avatarUrl: string | null } | null;
  stampCountText: string | null;
};

/**
 * Placed covers, kept across mounts: a shelf's rows recycle as it scrolls, and
 * the placement search tries a few hundred plate positions per cover.
 */
const LAYOUT_CACHE = new Map<string, PlacedGradeCover>();

type PlacedGradeCover = { layout: GradeCoverLayout; markKept: boolean };
const LAYOUT_CACHE_LIMIT = 300;

function placeGradeCover(
  surface: GradeCoverSurface,
  width: number,
  height: number,
  grade: PlaylistCoverGrade,
  render: PlaylistCoverRender | null,
  hasEmoji: boolean,
  mark: CoverStampGeometry['box'] | null,
): PlacedGradeCover {
  const climbKey = render
    ? [render.boardName, render.layoutId, render.sizeId, render.setIds, render.climbUuid, render.frames].join('|')
    : '';
  const markKey = mark ? [mark.x, mark.y, mark.w, mark.h].join(',') : '';
  const key = [surface, width, height, grade.kicker, grade.range.line, hasEmoji ? 1 : 0, climbKey, markKey].join('#');
  const cached = LAYOUT_CACHE.get(key);
  if (cached) {
    return cached;
  }
  const placed = layoutGradeCoverWithMark(
    {
      width,
      height,
      spec: GRADE_COVER_SPECS[surface],
      kicker: grade.kicker,
      range: grade.range,
      aspect: render ? coverBoardAspect(render) : null,
      lights: render ? coverClimbLights(render) : null,
      hasEmoji,
    },
    mark,
  );
  if (LAYOUT_CACHE.size >= LAYOUT_CACHE_LIMIT) {
    const oldest = LAYOUT_CACHE.keys().next();
    if (!oldest.done) {
      LAYOUT_CACHE.delete(oldest.value);
    }
  }
  LAYOUT_CACHE.set(key, placed);
  return placed;
}

/**
 * The plate, the type and the stamp, placed once per climb and size. A stamp
 * that would push the range below the ladder's second size, or the plate off
 * the cover, is left off (`layoutGradeCoverWithMark`).
 */
function GradeCoverBody({
  grade,
  render,
  surface,
  width,
  height,
  emoji,
  onArtError,
  stamp,
  stampFace,
  stampCountText,
}: GradeCoverBodyProps) {
  const spec = GRADE_COVER_SPECS[surface];
  const showEmoji = Boolean(emoji) && spec.emoji > 0;
  const stampBox = stamp?.box ?? null;
  const { layout, markKept } = useMemo(
    () => placeGradeCover(surface, width, height, grade, render, showEmoji, stampBox),
    [surface, width, height, grade, render, showEmoji, stampBox],
  );
  return (
    <>
      {render && layout.plate ? <CoverPlate render={render} plate={layout.plate} onArtError={onArtError} /> : null}
      <GradeLockup kicker={grade.kicker} layout={layout} spec={spec} width={width} hasEmoji={showEmoji} />
      {showEmoji && emoji ? (
        <RNText
          allowFontScaling={false}
          style={[
            styles.emoji,
            {
              right: spec.margin - 2,
              top: spec.margin - 4,
              fontSize: spec.emoji,
              lineHeight: emojiLineHeight(spec.emoji),
            },
          ]}
        >
          {emoji}
        </RNText>
      ) : null}
      {stamp && markKept ? <PlaylistCoverStamp geometry={stamp} face={stampFace} countText={stampCountText} /> : null}
    </>
  );
}

type CoverPlateProps = {
  render: PlaylistCoverRender;
  plate: GradeCoverPlate;
  onArtError: (error: unknown) => void;
};

/** A cover's veil: none, so the gradient shows between the holds. */
export const COVER_VEIL_OPACITY = 0;
/** The unlit holds on a cover: dimmed, so the lit climb stands out. The lit holds draw at full strength. */
export const COVER_UNLIT_HOLD_OPACITY = 0.4;

/**
 * One climb on its board, standing straight on the plate's bottom edge. See-through:
 * no panel, wash or shadow behind it, so only the holds draw on the gradient,
 * the unlit ones at {@link COVER_UNLIT_HOLD_OPACITY}. Covers only: the climb list and
 * the player draw their boards as before.
 */
export const CoverPlate = memo(function CoverPlate({ render, plate, onArtError }: CoverPlateProps) {
  const box = useMemo(() => coverRenderBox(render, plate.width, plate.height), [render, plate.width, plate.height]);
  const frame = useMemo(
    () => ({ left: plate.left, top: plate.top, width: plate.width, height: plate.height }),
    [plate.left, plate.top, plate.width, plate.height],
  );
  if (!box) {
    return null;
  }
  return (
    <View style={[styles.plate, frame]}>
      <ClimbListThumbnail
        climbUuid={render.climbUuid}
        frames={render.frames}
        boardName={render.boardName}
        layoutId={render.layoutId}
        sizeId={render.sizeId}
        setIds={render.setIds}
        size={box}
        cornerRadius={0}
        placeholderColor="transparent"
        maxVeilOpacity={COVER_VEIL_OPACITY}
        backgroundOpacity={COVER_UNLIT_HOLD_OPACITY}
        renderWidth={LIST_RENDER_WIDTH_FLOOR}
        loadSprayWall={false}
        onArtError={onArtError}
      />
    </View>
  );
});

type GradeLockupProps = {
  kicker: string;
  layout: GradeCoverLayout;
  spec: GradeCoverSpec;
  width: number;
  hasEmoji: boolean;
};

/**
 * The kicker and the range, top-left. The range never truncates (a V grade is
 * never cut): should the width estimate run short, the line shrinks a little to
 * fit rather than lose a character.
 */
function GradeLockup({ kicker, layout, spec, width, hasEmoji }: GradeLockupProps) {
  const lineWidth = width - spec.margin * 2;
  const kickerWidth = lineWidth - (hasEmoji ? spec.emoji * 1.1 + 4 : 0);
  return (
    <View style={[styles.lockup, { left: spec.margin, top: spec.margin - 2 }]}>
      <RNText
        allowFontScaling={false}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.7}
        style={[
          styles.kicker,
          { width: kickerWidth, fontSize: spec.kicker, lineHeight: kickerLineHeight(spec.kicker) },
        ]}
      >
        {kicker}
      </RNText>
      {layout.lines.map((line) => (
        <RNText
          key={line}
          allowFontScaling={false}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.6}
          style={[
            styles.range,
            {
              width: lineWidth,
              fontSize: layout.fontSize,
              lineHeight: rangeLineHeight(layout.fontSize),
              letterSpacing: rangeLetterSpacing(layout.fontSize),
            },
          ]}
        >
          {line}
        </RNText>
      ))}
    </View>
  );
}

/** The quick tile: the range on one line, or the low grade top-left and the high grade bottom-right. */
function GradeTileType({ grade }: { grade: PlaylistCoverGrade }) {
  const tile = layoutGradeTile(grade.range);
  if (tile.kind === 'none') {
    return null;
  }
  if (tile.kind === 'corners') {
    const corner = { fontSize: tile.fontSize, lineHeight: Math.round(tile.fontSize * 1.18) };
    return (
      <>
        <RNText allowFontScaling={false} numberOfLines={1} style={[styles.tileGrade, styles.tileLow, corner]}>
          {tile.low}
        </RNText>
        <RNText allowFontScaling={false} numberOfLines={1} style={[styles.tileGrade, styles.tileHigh, corner]}>
          {tile.high}
        </RNText>
      </>
    );
  }
  return (
    <View style={styles.centre}>
      <RNText
        allowFontScaling={false}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.6}
        style={[styles.tileGrade, styles.tileLine, { fontSize: tile.fontSize }]}
      >
        {tile.text}
      </RNText>
    </View>
  );
}

const styles = StyleSheet.create({
  cover: { overflow: 'hidden', borderCurve: 'continuous' },
  grain: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: '100%',
    height: '100%',
    opacity: GRAIN_OPACITY,
  },
  // The art is floored to whole points: sit it on the plate's bottom edge, not a hair above.
  plate: { position: 'absolute', alignItems: 'center', justifyContent: 'flex-end' },
  lockup: { position: 'absolute' },
  // Full white: at 92% the kicker fell to 4.1:1 on the lightest grade grounds, under the 4.5:1 small type needs.
  kicker: { color: iosSystemColors.white, fontWeight: '800', letterSpacing: KICKER_LETTER_SPACING },
  range: { color: iosSystemColors.white, fontWeight: '900' },
  emoji: { position: 'absolute' },
  centre: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileGrade: { color: iosSystemColors.white, fontWeight: '900', letterSpacing: GRADE_TILE_LETTER_SPACING },
  tileLow: { position: 'absolute', top: 4, left: GRADE_TILE_CORNER_INSET },
  tileHigh: { position: 'absolute', bottom: 4, right: GRADE_TILE_CORNER_INSET, textAlign: 'right' },
  tileLine: { width: GRADE_TILE_TEXT_WIDTH, textAlign: 'center' },
});
