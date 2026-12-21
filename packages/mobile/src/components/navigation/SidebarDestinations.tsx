import { createContext, useCallback, useContext, useMemo, type ComponentType, type ReactNode } from 'react';
import { FlashList } from '@shopify/flash-list';
import { ScrollView, StyleSheet, View, type ScrollViewProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { spacing } from '../../theme/tokens';

type Destination = { segment: string };
const destinationKey = (destination: Destination) => destination.segment;
const FooterContext = createContext<ReactNode>(null);

// FlashList owns the only scroll view. Keep its component identity stable across
// tab changes so updating the footer doesn't reset scroll or keyboard focus.
function SidebarScrollView({ children, ...props }: ScrollViewProps) {
  const footer = useContext(FooterContext);
  return (
    <ScrollView {...props}>
      <View accessibilityRole="tablist">{children}</View>
      {footer}
    </ScrollView>
  );
}

function DestinationSeparator() {
  return <View style={styles.separator} />;
}

type SidebarDestinationsProps<Item extends Destination> = {
  primary: Item[];
  account: Item;
  activeSegment: string;
  onPress: (destination: Item) => void;
  Row: ComponentType<{ destination: Item; focused: boolean; onPress: (destination: Item) => void }>;
  wallCell?: ReactNode;
};

/** Keep Profile pinned in tall windows and reachable past the wall cell in short ones. */
export function SidebarDestinations<Item extends Destination>({
  primary,
  account,
  activeSegment,
  onPress,
  Row,
  wallCell,
}: SidebarDestinationsProps<Item>) {
  const insets = useSafeAreaInsets();
  const renderItem = useCallback(
    ({ item }: { item: Item }) => <Row destination={item} focused={item.segment === activeSegment} onPress={onPress} />,
    [Row, activeSegment, onPress],
  );
  // The wall button is outside both tablists, so it never splits the primary
  // destinations or gets announced as a tab alongside Profile.
  const accountFocused = account.segment === activeSegment;
  const footer = useMemo(
    () => (
      <View style={styles.footer}>
        {wallCell}
        <View accessibilityRole="tablist">
          <Row destination={account} focused={accountFocused} onPress={onPress} />
        </View>
      </View>
    ),
    [Row, account, accountFocused, onPress, wallCell],
  );
  return (
    <FooterContext.Provider value={footer}>
      <FlashList
        data={primary}
        renderItem={renderItem}
        keyExtractor={destinationKey}
        ItemSeparatorComponent={DestinationSeparator}
        renderScrollComponent={SidebarScrollView}
        contentContainerStyle={{
          flexGrow: 1,
          paddingTop: insets.top + spacing[3],
          paddingBottom: insets.bottom + spacing[3],
        }}
      />
    </FooterContext.Provider>
  );
}

const styles = StyleSheet.create({
  separator: { height: spacing[1] },
  footer: {
    flexGrow: 1,
    justifyContent: 'flex-end',
    paddingTop: spacing[2],
    gap: spacing[1],
  },
});
