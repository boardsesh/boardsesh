import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNativeRootHeader } from '../../hooks/use-native-root-header';
import { useScrollEdgeBackdrop } from '../../hooks/use-scroll-edge-backdrop';
import { legacyProfileTabTarget } from '../../lib/profile-summary/legacy-profile-link';
import { useTheme } from '../../providers/theme-provider';
import { ReadableColumn } from '../ReadableColumn';
import { ProfileTopChrome } from '../you/ProfileTopChrome';
import { ProfileScreen, type ProfileScreenHandle } from './ProfileScreen';
import { useProfileViewer } from './use-profile-ownership';

/**
 * Your own Profile tab, the one-scroll Profile (#8682): the page, and over it the large title with the
 * Logbook and Share buttons. No segmented control; the Logbook and Sessions are pushed screens in this
 * stack. An old `?tab=` link (`legacyProfileTabTarget`) opens where that sub-tab's content lives now.
 */
export function OwnProfileTab() {
  const { systemColors } = useTheme();
  const insets = useSafeAreaInsets();
  const nativeRootHeader = useNativeRootHeader();
  // The id on the device answers offline, where the profile query never does.
  const viewer = useProfileViewer();
  // Seeded to the safe-area top plus the islands row, so the first paint clears the chrome.
  const [chromeHeight, setChromeHeight] = useState(() => (nativeRootHeader ? 0 : insets.top + 56));
  const scrollEdge = useScrollEdgeBackdrop();
  const screenRef = useRef<ProfileScreenHandle>(null);
  const openLogbook = useCallback(() => screenRef.current?.openLogbook('profile_bar'), []);
  useLegacyTabLink(viewer.known, viewer.id);

  return (
    <View style={[styles.container, { backgroundColor: systemColors.background }]}>
      <ReadableColumn style={styles.page}>
        <ProfileScreen
          ref={screenRef}
          userId={viewer.id}
          mode="self"
          topInset={chromeHeight}
          scrollEdge={scrollEdge.list}
        />
      </ReadableColumn>
      <ProfileTopChrome
        hideTabs
        activeTab="progress"
        onSelectTab={noop}
        onHeightChange={setChromeHeight}
        scrollEdge={scrollEdge.backdrop}
        onOpenLogbook={viewer.id ? openLogbook : undefined}
      />
    </View>
  );
}

/**
 * Clears `?tab=` and opens what it named, once the viewer is known. Cleared first, so going Back to the
 * Profile does not open it again.
 */
function useLegacyTabLink(known: boolean, viewerId: string | undefined) {
  const { tab } = useLocalSearchParams<{ tab?: string | string[] }>();
  useEffect(() => {
    if (tab === undefined) {
      return;
    }
    const target = legacyProfileTabTarget(tab, { known, id: viewerId });
    if (target.kind === 'wait') {
      return;
    }
    router.setParams({ tab: undefined });
    if (target.kind === 'push') {
      router.push(target.href);
    } else if (target.kind === 'navigate') {
      router.push(target.href, { withAnchor: true });
    }
  }, [tab, known, viewerId]);
}

const noop = () => {};

const styles = StyleSheet.create({
  container: { flex: 1 },
  // ReadableColumn supplies the 672pt cap, widened by any side safe area it pads: one column on iPad.
  page: { flex: 1 },
});
