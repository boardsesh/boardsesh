import { useIsFocused } from 'expo-router';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { useBottomChromeMetrics } from '../../hooks/use-bottom-chrome-metrics';
import { useNativeRootHeader } from '../../hooks/use-native-root-header';
import { usePhoneSplit } from '../../hooks/use-phone-split';
import { useHingePartiallyOpen } from '../../lib/device-hinge-store';
import { REST_TIMER_RESERVE } from '../../theme/layout';
import { IpadPlayPane } from '../play-drawer/IpadPlayPane';
import { NativeTabletContentView, PhoneSplitPaneView } from './NativeTabletContentView';
export function NativeTabletContent({ children }: { children: ReactNode }) {
  const nativeRootHeader = useNativeRootHeader();
  if (!(nativeRootHeader && Platform.OS === 'ios') || Platform.isPad === true) {
    return children;
  }
  return <PhoneSplitContentHost>{children}</PhoneSplitContentHost>;
}
const renderPane = (content: ReactNode | null) => <PhoneSplitPane content={content} />;
function PhoneSplitContentHost({ children }: { children: ReactNode }) {
  const phoneSplit = usePhoneSplit();
  return (
    <NativeTabletContentView phoneSplit={phoneSplit} renderPane={renderPane}>
      {children}
    </NativeTabletContentView>
  );
}
function PhoneSplitPane({ content }: { content: ReactNode | null }) {
  const partiallyFolded = useHingePartiallyOpen();
  const { fixedFooterBottom, tabBarBottom, nativeAccessoryReserve, jsQueueReserve } = useBottomChromeMetrics();
  // On the native split the tab inset includes the MiniPlayer. Reserve one
  // pill slot even between rests so fitting the board never changes its scale.
  const playerBottom = tabBarBottom + Math.max(nativeAccessoryReserve, jsQueueReserve) + REST_TIMER_RESERVE;
  const isFocused = useIsFocused();
  return (
    <PhoneSplitPaneView
      partiallyFolded={partiallyFolded}
      fixedFooterBottom={content == null ? playerBottom : fixedFooterBottom}
      content={content ?? <IpadPlayPane variant="phoneSplit" acceptsScrollHandoff={isFocused} />}
    />
  );
}
