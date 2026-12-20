import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { Asset } from 'expo-asset';
import { useTranslation } from 'react-i18next';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { StoryPage, StoryPageLabel } from '../../dev/stories/StoryPage';
import { DiscoverSetterShelf, SETTER_CIRCLE, type DiscoverSetter } from './DiscoverSetterShelf';

/** Discover's Kilter Homewall setters, as on the round-3 mocks. */
const SETTERS: readonly DiscoverSetter[] = [
  { username: 'kilterjackie', climbCount: 471 },
  { username: 'jwilder', climbCount: 449 },
  { username: 'briancarlson', climbCount: 447 },
  { username: 'senderone', climbCount: 443 },
  { username: 'tonykk', climbCount: 427 },
];

/**
 * Two climbers' photos: the owner-supplied spray wall photographs the spray
 * stories already use (`dev/fixtures/spray`). Real photos, and no faces.
 */
const PHOTO_ASSETS = [
  { setterUsername: 'jwilder', module: require('../../dev/fixtures/spray/spray-cherry.jpg') },
  { setterUsername: 'senderone', module: require('../../dev/fixtures/spray/spray-bowlo.jpg') },
] as const;

type StoryAvatar = { setterUsername: string; avatarUrl: string };

const noop = () => {};
const countLabel = (count: number) => `${count} climbs`;

/**
 * The row once `setterAvatars` has answered for two of its five names.
 *
 * The photos are copied to the device, then decoded once at the circle's size
 * by hidden images, and only then does the row mount: its circles hit the
 * decoded copies, so the capture shows the photos rather than the monograms
 * that sit under them while they load.
 */
function SetterPhotos({ onReady, onError }: StoryRenderControls) {
  const { t } = useTranslation('playlists');
  const [avatars, setAvatars] = useState<StoryAvatar[] | null>(null);
  const [decoded, setDecoded] = useState<ReadonlySet<string>>(new Set());
  const reported = useRef(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all(
      PHOTO_ASSETS.map(async ({ setterUsername, module }) => {
        const asset = Asset.fromModule(module);
        await asset.downloadAsync();
        return { setterUsername, avatarUrl: asset.localUri ?? asset.uri };
      }),
    ).then(
      (loaded) => {
        if (!cancelled) {
          setAvatars(loaded);
        }
      },
      (error: unknown) => {
        if (!cancelled) {
          onError(error);
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [onError]);

  const markDecoded = useCallback((avatarUrl: string) => {
    setDecoded((previous) => (previous.has(avatarUrl) ? previous : new Set(previous).add(avatarUrl)));
  }, []);
  const allDecoded = avatars !== null && avatars.every(({ avatarUrl }) => decoded.has(avatarUrl));

  useEffect(() => {
    if (!allDecoded || reported.current) {
      return;
    }
    let finalFrame = 0;
    const frame = requestAnimationFrame(() => {
      finalFrame = requestAnimationFrame(() => {
        reported.current = true;
        onReady();
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(finalFrame);
    };
  }, [allDecoded, onReady]);

  const title = t('library.sections.settersOn', { board: 'Kilter Homewall' });
  return (
    <StoryPage ground="plain">
      <StoryPageLabel>Two setters with a Boardsesh photo</StoryPageLabel>
      {allDecoded ? (
        <DiscoverSetterShelf
          title={title}
          setters={SETTERS}
          loading={false}
          countLabel={countLabel}
          avatars={avatars}
          onOpen={noop}
        />
      ) : (
        <View style={styles.decoders}>
          {avatars?.map(({ avatarUrl }) => (
            <Image
              key={avatarUrl}
              source={{ uri: avatarUrl }}
              onLoad={() => markDecoded(avatarUrl)}
              onError={() => onError(new Error(`Story photo failed to load: ${avatarUrl}`))}
              style={styles.decoder}
            />
          ))}
        </View>
      )}
      <StoryPageLabel>Offline, or before the photos answer</StoryPageLabel>
      <DiscoverSetterShelf title={title} setters={SETTERS} loading={false} countLabel={countLabel} onOpen={noop} />
    </StoryPage>
  );
}

const styles = StyleSheet.create({
  decoders: { height: SETTER_CIRCLE + 40, flexDirection: 'row', opacity: 0 },
  decoder: { width: SETTER_CIRCLE, height: SETTER_CIRCLE, borderRadius: SETTER_CIRCLE / 2 },
});

const stories: StoryModule = {
  title: 'Discover / Setter row',
  stories: {
    photos: {
      name: 'Setter photos beside monograms',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <SetterPhotos {...controls} />,
    },
  },
};
export default stories;
