import { Image } from 'expo-image';
import type { VideoThumbnail } from 'expo-video';
import { PostHogMaskView } from 'posthog-react-native';
import { memo, useEffect, useState } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import type { Archive } from '../../lib/attempts/use-archive';
import type { Attempt } from '../../lib/attempts/types';
import { openForStill } from '../../lib/climb-videos/video-still';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius } from '../../theme/tokens';
import { Icon } from '../Icon';

// One temporary decoder for the visible rows. Drop queued work when a list cell is recycled.
let queue = Promise.resolve();
const cache = new WeakMap<Archive, Map<string, VideoThumbnail>>();
/** A whole import, so scrolling back up never decodes again. Each still is at most 192 pixels wide. */
const KEPT = 50;
function remember(archive: Archive, key: string, frame: VideoThumbnail) {
  const frames = cache.get(archive) ?? new Map<string, VideoThumbnail>();
  frames.set(key, frame);
  const oldest = frames.keys().next().value;
  if (frames.size > KEPT && oldest !== undefined) {
    frames.delete(oldest);
  }
  cache.set(archive, frames);
}

/** The picture that is stored for a linked video, which also shows while the video itself is out of reach. */
const linkStills = new WeakMap<Archive, Map<string, string>>();
function useLinkStill(archive: Archive, { id, coverMs, link, version }: Props['attempt']): string | null {
  const key = [id, coverMs, version].join(':');
  const known = linkStills.get(archive)?.get(key) ?? null;
  const [read, setRead] = useState<{ archive: Archive; key: string; uri: string }>();
  const isLinked = link !== undefined;
  useEffect(() => {
    if (!isLinked) {
      return;
    }
    let isHere = true;
    void archive.links.stills.get(id, coverMs).then(
      (uri) => {
        if (uri === null || !archive.current()) {
          return;
        }
        const stills = linkStills.get(archive) ?? new Map<string, string>();
        linkStills.set(archive, stills.set(key, uri));
        if (isHere) {
          setRead({ archive, key, uri });
        }
      },
      () => {},
    );
    return () => {
      isHere = false;
    };
    // Once the video is back within reach there can be a picture where there was none.
  }, [archive, isLinked, link, id, coverMs, key]);
  if (!isLinked) {
    return null;
  }
  return read?.archive === archive && read.key === key ? read.uri : known;
}

type Props = {
  archive: Archive;
  attempt: Pick<Attempt, 'id' | 'coverMs' | 'durationMs' | 'local' | 'link' | 'version'>;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
  ambient?: boolean;
  /** Something else is drawn over it, so an empty one stays empty. */
  isPlain?: boolean;
};

export const AttemptStill = memo(function AttemptStill({ archive, attempt, compact, style, ambient, isPlain }: Props) {
  const { systemColors } = useTheme();
  const { id, coverMs, durationMs, link } = attempt;
  const local = attempt.local && link === undefined;
  const linkStill = useLinkStill(archive, attempt);
  const key = id + ':' + coverMs;
  const [read, setRead] = useState<{ archive: Archive; key: string; frame: VideoThumbnail }>();
  useEffect(() => {
    let current = true;
    if (local && !cache.get(archive)?.has(key)) {
      queue = queue
        .then(async () => {
          if (!current || !archive.current()) {
            return;
          }
          const uri = archive.uri(id);
          if (!uri) {
            return;
          }
          const frame =
            cache.get(archive)?.get(key) ??
            (await openForStill(uri, async (player) => {
              const at = Math.max(0, Math.min(coverMs, durationMs - 40)) / 1000;
              const [image] = await player.generateThumbnailsAsync([at], { maxWidth: 192, maxHeight: 192 });
              return image;
            }));
          if (frame && current && archive.current()) {
            remember(archive, key, frame);
            setRead({ archive, key, frame });
          }
        })
        .catch(() => {});
    }
    return () => {
      current = false;
    };
  }, [archive, id, key, coverMs, durationMs, local]);
  const frame = read?.archive === archive && key === read.key ? read.frame : cache.get(archive)?.get(key);
  const picture = linkStill === null ? local && frame : { uri: linkStill };
  const placeholder = ambient || isPlain ? null : <Icon name="video" size={22} color={systemColors.secondaryLabel} />;
  return (
    <PostHogMaskView style={[styles.frame, compact && styles.compact, { backgroundColor: systemColors.fill }, style]}>
      {picture ? (
        <Image
          source={picture}
          blurRadius={ambient ? 50 : 0}
          recyclingKey={key}
          cachePolicy="none"
          style={StyleSheet.absoluteFill}
          contentFit="cover"
        />
      ) : (
        placeholder
      )}
    </PostHogMaskView>
  );
});

const styles = StyleSheet.create({
  frame: {
    width: 72,
    height: 88,
    borderRadius: borderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  compact: { width: 44, height: 44 },
});
