import type { NativeStackNavigationOptions } from 'expo-router';
import { View } from 'react-native';
import { ownHeaderRight } from '../../../hooks/use-header-actions';

const renderNoTitle = () => <View collapsable={false} accessible={false} />;

/**
 * A bar over the page that draws nothing of its own but its buttons: the page's light runs up under it, and
 * `SessionDetailView` has the title that comes in on scroll. `title` still names the page in the back menu.
 * Until the page is there the bar has the title itself.
 */
export function sessionHeaderOptions(
  title: string,
  isPageThere: boolean,
  headerRight: NativeStackNavigationOptions['headerRight'],
): NativeStackNavigationOptions {
  return {
    headerShown: true,
    headerLargeTitle: false,
    headerTransparent: true,
    headerBlurEffect: 'none',
    headerStyle: { backgroundColor: 'transparent' },
    // iOS 26 would dim the light under the bar. The list it is for is looked up when this changes, so not before there
    // is one.
    scrollEdgeEffects: { top: isPageThere ? 'hidden' : 'automatic' },
    title,
    headerTitle: isPageThere ? renderNoTitle : undefined,
    ...ownHeaderRight(headerRight),
  };
}
