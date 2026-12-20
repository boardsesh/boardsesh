import { memo, useMemo } from 'react';
import { StyleSheet, Text as RNText, View } from 'react-native';
import { Avatar } from '../Avatar';
import { Icon } from '../Icon';
import { iosSystemColors } from '../../theme/ios-colors';
import {
  COVER_STAMP_COUNT_PAD_END,
  COVER_STAMP_COUNT_PAD_START,
  COVER_STAMP_FACE_PAD,
  COVER_STAMP_GAP,
  COVER_STAMP_RING,
  coverStampFaceOuter,
  type CoverStampGeometry,
} from './playlist-cover-stamp-layout';

/** Black at 48% under white type: 4.97:1 even on the brightest grade ground (V0's yellow). */
export const STAMP_FILL = 'rgba(0, 0, 0, 0.48)';
const RING_FILL = 'rgba(255, 255, 255, 0.9)';
const HAIRLINE_FILL = 'rgba(0, 0, 0, 0.18)';

export type StampFace = { name: string; avatarUrl: string | null };

/** The creator's face: their photo, or their monogram when there is none (or it can't load, offline too). */
export const StampAvatar = memo(function StampAvatar({ face, size }: { face: StampFace; size: number }) {
  return <Avatar uri={face.avatarUrl} name={face.name} size={size} fallback="monogram" accessibilityLabel="" />;
});

/** A face with nothing beside it: a white ring, then a hairline, so it reads on any ground. */
const RingedFace = memo(function RingedFace({ face, size }: { face: StampFace; size: number }) {
  const outer = coverStampFaceOuter(size);
  const ring = size + COVER_STAMP_RING * 2;
  const frames = useMemo(
    () => ({
      outer: { width: outer, height: outer, borderRadius: outer / 2 },
      ring: { width: ring, height: ring, borderRadius: ring / 2 },
    }),
    [outer, ring],
  );
  return (
    <View style={[styles.hairline, frames.outer]}>
      <View style={[styles.ring, frames.ring]}>
        <StampAvatar face={face} size={size} />
      </View>
    </View>
  );
});

/**
 * A cover's stamp (Discover round 5, S4): bottom-left on the gradient, never on
 * the plate. Someone else's list: their face, a bookmark and the save count in
 * one capsule (the face alone at 0 saves and on the 104pt card); yours and
 * Boardsesh's: the count alone. Fixed sizes: a cover is artwork, so the stamp
 * doesn't grow with the text size. Hidden from the screen reader: the card's
 * label says it in words.
 */
export const PlaylistCoverStamp = memo(function PlaylistCoverStamp({
  geometry,
  face,
  countText,
}: {
  geometry: CoverStampGeometry;
  face: StampFace | null;
  countText: string | null;
}) {
  const { kind, box, faceSize, pillHeight, countSize, glyphSize } = geometry;
  const frame = useMemo(() => ({ left: box.x, top: box.y }), [box.x, box.y]);
  const pill = useMemo(
    () => ({
      height: pillHeight,
      borderRadius: pillHeight / 2,
      paddingLeft: kind === 'facePill' ? COVER_STAMP_FACE_PAD : COVER_STAMP_COUNT_PAD_START,
    }),
    [kind, pillHeight],
  );
  const count = useMemo(() => ({ fontSize: countSize, lineHeight: countSize + 3 }), [countSize]);
  if (kind === 'face') {
    return face ? (
      <View style={[styles.stamp, frame]} pointerEvents="none">
        <RingedFace face={face} size={faceSize} />
      </View>
    ) : null;
  }
  return (
    <View style={[styles.stamp, styles.pill, frame, pill]} pointerEvents="none">
      {kind === 'facePill' && face ? <StampAvatar face={face} size={faceSize} /> : null}
      <Icon name="saved.fill" size={glyphSize} color={iosSystemColors.white} maxFontSizeMultiplier={1} />
      <RNText allowFontScaling={false} numberOfLines={1} style={[styles.count, count]}>
        {countText}
      </RNText>
    </View>
  );
});

const styles = StyleSheet.create({
  stamp: { position: 'absolute' },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: COVER_STAMP_GAP,
    paddingRight: COVER_STAMP_COUNT_PAD_END,
    backgroundColor: STAMP_FILL,
  },
  hairline: { alignItems: 'center', justifyContent: 'center', backgroundColor: HAIRLINE_FILL },
  ring: { alignItems: 'center', justifyContent: 'center', backgroundColor: RING_FILL },
  count: { color: iosSystemColors.white, fontWeight: '600', fontVariant: ['tabular-nums'] },
});
