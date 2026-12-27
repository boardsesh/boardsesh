import type { ComponentProps, ReactNode } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { spacing } from '../../theme/tokens';
import { isLargeText } from '../attempts/review-metrics';
import { ReadableColumn } from '../ReadableColumn';
import { SheetTopBar } from '../SheetTopBar';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { usePageTop } from './use-page-top';

type PostPageProps = {
  /** Only a title: anything next to the buttons gets cut with large text. */
  bar: Omit<ComponentProps<typeof SheetTopBar>, 'subtitle' | 'wrapSubtitle'>;
  /**
   * Right under the bar, each on lines of its own and as tall as it needs, so a grade is never cut. With large text
   * it scrolls with the page, or it would leave the page no room.
   */
  about?: readonly (string | null | undefined)[];
  /** Under those, and in sight however far the page is scrolled. */
  status?: ReactNode;
  /** Nothing on the page takes a touch. The bar says for itself what it takes. */
  isHeld?: boolean;
  children: ReactNode;
};

/** The bar and the page under it, for both steps of posting a video. */
export function PostPage({ bar, about = [], status, isHeld = false, children }: PostPageProps) {
  const insets = useSafeAreaInsets();
  const paddingTop = usePageTop();
  const isLarge = isLargeText(useWindowDimensions().fontScale);
  const lines = about.filter((line) => !!line);
  const words = lines.length > 0 && (
    <View style={[styles.about, !isLarge && styles.fixed]}>
      {lines.map((line) => (
        <Text key={line} variant="footnote" color={storyColors.secondaryLabel} testID="post-about">
          {line}
        </Text>
      ))}
    </View>
  );
  return (
    <View style={[styles.page, { paddingTop }]}>
      <SheetTopBar {...bar} />
      {words && !isLarge ? <ReadableColumn>{words}</ReadableColumn> : null}
      {status}
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing[4] }]}
        alwaysBounceVertical={false}
      >
        <ReadableColumn style={styles.column} pointerEvents={isHeld ? 'none' : 'auto'}>
          {isLarge ? words : null}
          {children}
        </ReadableColumn>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: storyColors.ground },
  about: { gap: spacing[1] },
  // Scrolled with the page, the page's own padding is around it.
  fixed: { paddingHorizontal: spacing[4], paddingTop: spacing[2] },
  content: { flexGrow: 1, paddingHorizontal: spacing[4], paddingTop: spacing[3] },
  column: { flexGrow: 1, gap: spacing[3] },
});
