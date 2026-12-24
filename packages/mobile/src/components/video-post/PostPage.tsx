import type { ComponentProps, ReactNode } from 'react';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { spacing } from '../../theme/tokens';
import { useCreateClimbPresentation } from '../create-climb/use-create-climb-presentation';
import { ReadableColumn } from '../ReadableColumn';
import { SheetTopBar } from '../SheetTopBar';
import { storyColors } from '../story-player/story-palette';

type PostPageProps = {
  bar: ComponentProps<typeof SheetTopBar>;
  /** Nothing on the page takes a touch. The bar says for itself what it takes. */
  isHeld?: boolean;
  children: ReactNode;
};

/** The bar and the page under it, for both steps of posting a video. */
export function PostPage({ bar, isHeld = false, children }: PostPageProps) {
  const insets = useSafeAreaInsets();
  // On an iPad it is a card, like New climb, and a card starts below the status bar.
  const isCard = useCreateClimbPresentation() === 'card' && Platform.OS === 'ios';
  return (
    <View style={[styles.page, { paddingTop: isCard ? 0 : insets.top }]}>
      <SheetTopBar {...bar} />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing[4] }]}
        alwaysBounceVertical={false}
      >
        <ReadableColumn style={styles.column} pointerEvents={isHeld ? 'none' : 'auto'}>
          {children}
        </ReadableColumn>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: storyColors.ground },
  content: { flexGrow: 1, paddingHorizontal: spacing[4], paddingTop: spacing[3] },
  column: { flexGrow: 1, gap: spacing[3] },
});
