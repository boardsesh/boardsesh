import { memo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { runOnJS, useAnimatedReaction, type SharedValue } from 'react-native-reanimated';
import type { VideoPlayer, VideoThumbnail } from 'expo-video';
import { storyColors } from '../story-player/story-palette';
import { lastFrameOf } from './frames';
import { STRIP_HEIGHT } from './StripStills';
import { SECOND } from './use-strip-pan';
import { useTileStills } from './use-tile-stills';

/** A very narrow video would otherwise need hundreds of stills. */
const NARROWEST = 24;
/** Points of strip to read stills for on either side of the line. */
const READ_AROUND = 900;
/** Between tiles, so a strip can be seen moving before its stills are there. */
const GAP = 1;
/** Half strips drawn on either side of the line. One is on screen, the rest is there before a flick is. */
const DRAWN_AROUND = 3;

type StripTilesProps = {
  player: VideoPlayer;
  seconds: number;
  aspect: number;
  flipped: boolean;
  /** Of the strip on screen, once that is known. */
  width: number;
  spot: SharedValue<number>;
  paused: boolean;
};

/** The stills around the line. The rest of the video is not drawn. */
export const StripTiles = memo(function StripTiles({
  player,
  seconds,
  aspect,
  flipped,
  width,
  spot,
  paused,
}: StripTilesProps) {
  const half = width / 2;
  // In half strips, so a drag draws again only now and then.
  const [near, setNear] = useState(() => Math.round(spot.get() / half));
  useAnimatedReaction(
    () => Math.round(spot.value / half),
    (now, before) => {
      if (now !== before) {
        runOnJS(setNear)(now);
      }
    },
    [half],
  );
  const tileWidth = Math.max(NARROWEST, STRIP_HEIGHT * aspect);
  const count = Math.ceil((seconds * SECOND) / tileWidth);
  const tileAt = (spotOnStrip: number) => Math.min(count - 1, Math.max(0, Math.floor(spotOnStrip / tileWidth)));
  const stills = useTileStills({
    player,
    count,
    tileSeconds: tileWidth / SECOND,
    last: lastFrameOf(seconds),
    height: STRIP_HEIGHT,
    middle: tileAt(near * half),
    reach: Math.ceil(READ_AROUND / tileWidth),
    paused,
  });
  const first = tileAt((near - DRAWN_AROUND) * half);
  const lastTile = tileAt((near + DRAWN_AROUND) * half);
  return Array.from({ length: lastTile - first + 1 }, (_, place) => first + place).map((index) => {
    const left = index * tileWidth;
    return (
      <Tile
        key={index}
        left={left}
        width={Math.min(tileWidth - GAP, seconds * SECOND - left)}
        still={stills.get(index)}
        flipped={flipped}
      />
    );
  });
});

type TileProps = { left: number; width: number; still: VideoThumbnail | undefined; flipped: boolean };

const Tile = memo(function Tile({ left, width, still, flipped }: TileProps) {
  return (
    <View style={[styles.tile, { left, width }]}>
      {still ? (
        <Image
          source={still}
          style={[styles.still, flipped ? styles.flipped : null]}
          contentFit="cover"
          transition={120}
        />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  // Its own ground, so the strip has ends where the video has them.
  tile: { position: 'absolute', height: STRIP_HEIGHT, overflow: 'hidden', backgroundColor: storyColors.quiet },
  still: { flex: 1 },
  flipped: { transform: [{ scaleX: -1 }] },
});
