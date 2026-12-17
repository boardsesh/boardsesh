import { memo, useCallback, useMemo, useState } from 'react';
import { StyleSheet, Text as RNText, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { PlaylistCoverRender } from '../../lib/playlists/playlist-cover-board';
import type { PlaylistCoverGrade } from '../../lib/playlists/playlist-cover-grade';
import { compactSaveCount, decimalSeparatorFor, playlistStampLabel } from '../../lib/playlists/playlist-stamp';
import { useCoverCandidate } from '../../lib/playlists/use-cover-candidate';
import { scopedRouter as router } from '../../lib/routing/scoped-navigation';
import { useTheme } from '../../providers/theme-provider';
import { materialSurfaces, withAlpha } from '../../theme/colors';
import { iosDarkColors, iosSystemColors } from '../../theme/ios-colors';
import { selectByVariant } from '../../theme/variants';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { READABLE_CONTENT_WIDTH } from '../ReadableColumn';
import { coverBoardAspect } from './playlist-cover-layout';
import {
  KICKER_LETTER_SPACING,
  kickerLineHeight,
  rangeLetterSpacing,
  rangeLineHeight,
} from './playlist-grade-cover-layout';
import {
  PAGE_HEADER_DEFAULT_ASPECT,
  PAGE_HEADER_KICKER,
  PAGE_HEADER_MARGIN,
  PAGE_HEADER_STAMP_HEIGHT,
  layoutPlaylistPageHeader,
  type PageHeaderStamp,
} from './playlist-page-header-layout';
import { CoverPlate, GradeGround, gradeCoverAccessibilityLabel } from './PlaylistCoverArt';
import { STAMP_FILL, StampAvatar } from './PlaylistCoverStamp';

/** The stamp on the playlist page: the cover's, with the creator's name, and their id to open their profile. */
export type PlaylistPageStamp = {
  /** Someone else's list: their name; absent shows no face (yours, or a Boardsesh list). */
  creatorName?: string;
  creatorAvatarUrl?: string | null;
  /** Opens their profile from the stamp. */
  creatorUserId?: string;
  /** Climbers other than the owner who saved it, above 0, on a public list; absent shows no count. */
  saveCount?: number;
};

/** The page's stamp: its face, the name and the count may grow a little with the text size, never past this. */
const STAMP_MAX_SCALE = 1.3;
const STAMP_FACE = 22;
/** The stamp's name and count: drawn on the artwork like the range, so a fixed size that grows only to the cap above. */
const STAMP_TEXT = 14;
/** The fade's stops: slow to start, so the gradient's colour holds, then solid page by the plate's foot. */
const FADE_ALPHAS = [0, 0.12, 0.45, 0.82] as const;
const FADE_LOCATIONS = [0, 0.2, 0.5, 0.8, 1] as const;
const FADE_START = { x: 0, y: 0 } as const;
const FADE_END = { x: 0, y: 1 } as const;

export type PlaylistPageHeaderProps = {
  grade: PlaylistCoverGrade | null;
  smartIcon?: string;
  stops: readonly [string, string];
  /** The climbs the plate may draw, best first: the first that renders. */
  candidates: readonly PlaylistCoverRender[];
  /** The first page is loading: keep the plate's room, draw no climb yet. */
  pending: boolean;
  stamp: PlaylistPageStamp | null;
};

/**
 * A graded list's range and stamp, or a smart list's preset emoji, over a
 * full-bleed gradient with one climb standing straight on the right,
 * its unlit holds dimmed. The gradient fades into the page (black in dark mode,
 * white in light) under the plate; the title follows below. Nothing is drawn
 * over the climb.
 */
export const PlaylistPageHeader = memo(function PlaylistPageHeader({
  grade,
  smartIcon,
  stops,
  candidates,
  pending,
  stamp,
}: PlaylistPageHeaderProps) {
  const { t } = useTranslation('playlists');
  const window = useWindowDimensions();
  // The page sits in the readable column: its width until the header has measured itself.
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null);
  const width = measuredWidth ?? Math.min(window.width, READABLE_CONTENT_WIDTH);
  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const next = Math.round(event.nativeEvent.layout.width);
    if (next > 0) {
      setMeasuredWidth((current) => (current === next ? current : next));
    }
  }, []);
  const insets = useSafeAreaInsets();
  const { colorScheme, variant } = useTheme();
  const { render, onRenderError } = useCoverCandidate(candidates);
  // The plate's room comes from the first candidate's board, ready or not, so the range doesn't jump when it lands.
  // A smart list can span boards. Centre its emoji if none of them can draw.
  const firstCandidate = grade ? candidates[0] : render;
  const fallbackAspect = pending ? PAGE_HEADER_DEFAULT_ASPECT : null;
  const aspect = firstCandidate ? coverBoardAspect(firstCandidate) : fallbackAspect;
  const renderUuid = render?.climbUuid;
  // A climb that fails to draw hands the plate to the next candidate.
  const handleArtError = useCallback(() => {
    if (renderUuid) {
      onRenderError(renderUuid);
    }
  }, [renderUuid, onRenderError]);
  const fallbackStamp = stamp?.saveCount ? 'count' : 'none';
  const stampKind: PageHeaderStamp = stamp?.creatorName ? 'face' : fallbackStamp;
  const hasStamp = stampKind !== 'none';
  const layout = useMemo(
    () =>
      layoutPlaylistPageHeader({
        width,
        topInset: insets.top,
        range: grade?.range ?? null,
        kicker: grade?.kicker ?? '',
        aspect,
        stamp: stampKind,
      }),
    [width, insets.top, grade?.range, grade?.kicker, aspect, stampKind],
  );
  const background = selectByVariant(variant, {
    liquidGlass: colorScheme === 'dark' ? iosDarkColors.background : iosSystemColors.white,
    material: materialSurfaces[colorScheme].secondaryBackground,
  });
  const fade = useMemo(
    () =>
      [
        withAlpha(background, FADE_ALPHAS[0]),
        withAlpha(background, FADE_ALPHAS[1]),
        withAlpha(background, FADE_ALPHAS[2]),
        withAlpha(background, FADE_ALPHAS[3]),
        background,
      ] as const,
    [background],
  );
  const frames = useMemo(
    () => ({
      root: { height: layout.height },
      fade: { top: layout.fadeFrom, height: layout.fadeTo - layout.fadeFrom },
      foot: { top: layout.fadeTo, backgroundColor: background },
      // The kicker and the range keep to the text column, so neither reaches the climb.
      lockup: { left: layout.lockupLeft, top: layout.lockupTop, width: layout.lockupWidth },
      emoji: { fontSize: layout.fontSize, lineHeight: Math.round(layout.fontSize * 1.4) },
      emojiSlot: { height: layout.fadeFrom - layout.lockupTop },
      kicker: { fontSize: PAGE_HEADER_KICKER, lineHeight: kickerLineHeight(PAGE_HEADER_KICKER) },
      range: {
        width: layout.lockupWidth,
        fontSize: layout.fontSize,
        lineHeight: rangeLineHeight(layout.fontSize),
        letterSpacing: rangeLetterSpacing(layout.fontSize),
      },
      // The stamp keeps to the range's column, so a long name never reaches the climb.
      stamp: { left: PAGE_HEADER_MARGIN, top: layout.stampTop, maxWidth: layout.lockupWidth },
    }),
    [layout, background],
  );
  return (
    <View style={frames.root} onLayout={handleLayout}>
      <View style={[StyleSheet.absoluteFill, styles.clip]}>
        <GradeGround stops={stops} />
      </View>
      <LinearGradient
        pointerEvents="none"
        colors={fade}
        locations={FADE_LOCATIONS}
        start={FADE_START}
        end={FADE_END}
        style={[styles.band, frames.fade]}
      />
      <View pointerEvents="none" style={[styles.band, styles.foot, frames.foot]} />
      {render && layout.plate && !pending ? (
        <CoverPlate render={render} plate={layout.plate} onArtError={handleArtError} />
      ) : null}
      {grade ? (
        <View
          style={[styles.lockup, frames.lockup]}
          accessible
          accessibilityRole="image"
          accessibilityLabel={gradeCoverAccessibilityLabel(grade, t)}
        >
          <RNText
            allowFontScaling={false}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
            style={[styles.kicker, frames.kicker]}
          >
            {grade.kicker}
          </RNText>
          {layout.lines.map((line) => (
            // A V-grade is never cut: should the width estimate run short, the line shrinks to fit.
            <RNText
              key={line}
              allowFontScaling={false}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.6}
              style={[styles.range, frames.range]}
            >
              {line}
            </RNText>
          ))}
        </View>
      ) : (
        <View
          style={[styles.lockup, frames.lockup, styles.emojiSlot, frames.emojiSlot]}
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <RNText allowFontScaling={false} style={frames.emoji}>
            {smartIcon}
          </RNText>
        </View>
      )}
      {stamp && hasStamp ? (
        <View style={[styles.stampSlot, frames.stamp]}>
          <PageStamp stamp={stamp} />
        </View>
      ) : null}
    </View>
  );
});

/**
 * "◯ Sam · 🔖 12" under the range: someone else's list shows their face, name
 * and the count, and opens their profile; your own list shows the count once
 * others have saved it. The screen reader hears "Saved by 12, made by Sam".
 */
const PageStamp = memo(function PageStamp({ stamp }: { stamp: PlaylistPageStamp }) {
  const { t, i18n } = useTranslation('playlists');
  const { creatorName, creatorAvatarUrl, creatorUserId, saveCount } = stamp;
  const language = i18n.language;
  const face = useMemo(
    () => (creatorName ? { name: creatorName, avatarUrl: creatorAvatarUrl ?? null } : null),
    [creatorName, creatorAvatarUrl],
  );
  const countText = saveCount ? compactSaveCount(saveCount, decimalSeparatorFor(language)) : null;
  const label = playlistStampLabel({ stampCreatorName: creatorName, stampSaveCount: saveCount }, t, language);
  const openProfile = useCallback(() => {
    if (creatorUserId) {
      router.push({ pathname: '/users/[userId]', params: { userId: creatorUserId } });
    }
  }, [creatorUserId]);
  const content = (
    <>
      {face ? (
        <>
          <StampAvatar face={face} size={STAMP_FACE} />
          <RNText maxFontSizeMultiplier={STAMP_MAX_SCALE} numberOfLines={1} style={styles.stampName}>
            {face.name}
          </RNText>
        </>
      ) : null}
      {countText ? (
        <>
          {face ? <View style={styles.stampDot} /> : null}
          <Icon name="saved.fill" size={11} color={iosSystemColors.white} maxFontSizeMultiplier={STAMP_MAX_SCALE} />
          <RNText maxFontSizeMultiplier={STAMP_MAX_SCALE} numberOfLines={1} style={styles.stampCount}>
            {countText}
          </RNText>
        </>
      ) : null}
    </>
  );
  const pillStyle = [styles.stamp, face ? styles.stampWithFace : styles.stampCountOnly];
  if (face && creatorUserId) {
    return (
      <PressableSurface
        onPress={openProfile}
        feedback="opacity"
        hitSlop={STAMP_HIT_SLOP}
        accessibilityRole="button"
        accessibilityLabel={label ?? undefined}
        accessibilityHint={t('save.openCreator', { name: face.name })}
        style={pillStyle}
      >
        {content}
      </PressableSurface>
    );
  }
  return (
    <View style={pillStyle} accessible accessibilityLabel={label ?? undefined}>
      {content}
    </View>
  );
});

// The capsule is 28pt tall; the slop takes the target to 44pt.
const STAMP_HIT_SLOP = { top: 8, bottom: 8, left: 4, right: 4 } as const;

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
  band: { position: 'absolute', left: 0, right: 0 },
  foot: { bottom: 0 },
  lockup: { position: 'absolute' },
  emojiSlot: { alignItems: 'center', justifyContent: 'center' },
  kicker: { color: iosSystemColors.white, fontWeight: '800', letterSpacing: KICKER_LETTER_SPACING },
  range: { color: iosSystemColors.white, fontWeight: '900' },
  stampSlot: { position: 'absolute', flexDirection: 'row' },
  stamp: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: PAGE_HEADER_STAMP_HEIGHT,
    borderRadius: PAGE_HEADER_STAMP_HEIGHT / 2,
    paddingRight: 11,
    backgroundColor: STAMP_FILL,
    flexShrink: 1,
  },
  stampWithFace: { paddingLeft: 3 },
  stampCountOnly: { paddingLeft: 10 },
  stampName: { color: iosSystemColors.white, fontSize: STAMP_TEXT, fontWeight: '600', marginLeft: 2, flexShrink: 1 },
  stampDot: {
    width: 3,
    height: 3,
    borderRadius: 1.5,
    backgroundColor: 'rgba(255, 255, 255, 0.7)',
    marginHorizontal: 2,
  },
  stampCount: { color: iosSystemColors.white, fontSize: STAMP_TEXT, fontWeight: '600', fontVariant: ['tabular-nums'] },
});
