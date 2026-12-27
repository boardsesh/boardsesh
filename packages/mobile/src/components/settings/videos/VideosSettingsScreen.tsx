import { PostHogMaskView } from 'posthog-react-native';
import { useCallback, useMemo } from 'react';
import { Redirect } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { StyleSheet } from 'react-native';
import { hapticLight, hapticSelection } from '../../../lib/haptics';
import { scopedRouter as router } from '../../../lib/routing/scoped-navigation';
import { trackSettingChanged } from '../../../lib/settings-analytics';
import { useSetting } from '../../../settings';
import { MoreForm } from '../../MoreForm';
import { openAllVideos } from '../../attempts/open-attempts';
import { buildVideosHome } from './home-sections';
import { usePersonalTrouble } from './personal-status';
import { useAlbum } from './use-album';
import { useVideoNotices } from './use-video-notices';
import { totalOf, useVideoStorage } from './use-video-storage';
import { useVideosPage, type VideosPage } from './use-videos-page';
import { useWatching } from './use-watching';

/** Hiding the row in Settings is not a guard: a link reaches this page directly. */
export function VideosSettingsScreen() {
  const page = useVideosPage();
  if (page === null) {
    return <Redirect href="/settings" />;
  }
  return page ? <VideosSettings {...page} /> : null;
}

const openStorage = () => {
  hapticLight();
  router.push('/settings/video-storage');
};
const openButtons = () => {
  hapticLight();
  router.push('/settings/video-buttons');
};

/**
 * Settings › Videos. Only the Logbook's row reports a change: how many videos somebody has, what they take up and
 * whether we remember what they watched are nobody's business.
 */
function VideosSettings({ compares, adds, watches, stores }: VideosPage) {
  const { t } = useTranslation('common');
  const { archive, library, bytes } = useVideoStorage(compares);
  const trouble = usePersonalTrouble(archive);
  const [offerShown, setOfferShown] = useSetting('logbookCompareOfferShown');
  const album = useAlbum(archive);
  const watching = useWatching(watches);
  const notices = useVideoNotices(adds || watches);

  const onOfferChange = useCallback(
    (shown: boolean) => {
      hapticSelection();
      trackSettingChanged('videos', 'logbookCompareOfferShown', shown);
      setOfferShown(shown);
    },
    [setOfferShown],
  );
  const model = useMemo(
    () =>
      buildVideosHome(t, {
        library: archive && {
          count: library && totalOf(library, 'count'),
          toSort: library?.toSort.count ?? 0,
          onOpen: () => archive.current() && openAllVideos(archive.owner),
        },
        storage: stores ? { bytes, trouble, onOpen: openStorage } : null,
        album,
        onOpenButtons: watches ? openButtons : null,
        offer: compares || adds ? { shown: offerShown, compares, adds, onChange: onOfferChange } : null,
        watching: watches ? watching : null,
        notices,
      }),
    [
      t,
      archive,
      library,
      stores,
      bytes,
      trouble,
      album,
      watches,
      compares,
      adds,
      offerShown,
      onOfferChange,
      watching,
      notices,
    ],
  );
  // Around the page from its first frame: put on later it would draw the whole form anew.
  return (
    <PostHogMaskView style={styles.fill}>
      <MoreForm model={model} />
    </PostHogMaskView>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
