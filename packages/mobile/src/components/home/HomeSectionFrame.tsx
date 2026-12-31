import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { SHELF_HEADER_CONTENT_GAP, SHELF_SECTION_GAP, ShelfHeader } from '../ShelfHeader';
import { spacing } from '../../theme/tokens';

/**
 * A Home card or list under its shelf header, inset to the page's gutter. As far
 * from the next section as a `ShelfSection`, which is for a shelf that runs from
 * edge to edge.
 */
export function HomeSectionFrame({
  title,
  caption,
  trailing,
  testID,
  children,
}: {
  title: string;
  /** A line under the title ("3 new on your 12x12"). */
  caption?: string;
  /** At the header's trailing edge, such as a `TextAction` ("Mark as seen"). */
  trailing?: ReactNode;
  testID: string;
  children: ReactNode;
}) {
  return (
    <View style={styles.section} testID={testID}>
      <ShelfHeader title={title} caption={caption} trailing={trailing} />
      <View style={styles.body}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    paddingBottom: SHELF_SECTION_GAP,
  },
  body: {
    paddingTop: SHELF_HEADER_CONTENT_GAP,
    paddingHorizontal: spacing[4],
  },
});
