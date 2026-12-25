import type { ComponentProps, ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { spacing } from '../../theme/tokens';
import { ReadableColumn } from '../ReadableColumn';
import { SheetTopBar } from '../SheetTopBar';
import { storyColors } from '../story-player/story-palette';
import { usePageTop } from './use-page-top';

type PostPageProps = {
  bar: ComponentProps<typeof SheetTopBar>;
  /** Under the bar, and in sight however far the page is scrolled. */
  status?: ReactNode;
  /** Nothing on the page takes a touch. The bar says for itself what it takes. */
  isHeld?: boolean;
  children: ReactNode;
};

/** The bar and the page under it, for both steps of posting a video. */
export function PostPage({ bar, status, isHeld = false, children }: PostPageProps) {
  const insets = useSafeAreaInsets();
  const paddingTop = usePageTop();
  return (
    <View style={[styles.page, { paddingTop }]}>
      <SheetTopBar {...bar} />
      {status}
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
