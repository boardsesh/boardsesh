import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { MyClimbsSegment } from '../../lib/my-climbs/my-climbs-drafts';
import { spacing } from '../../theme/tokens';
import { SegmentedControl } from '../SegmentedControl';

type MyClimbsSegmentBarProps = {
  selected: MyClimbsSegment;
  onSelect: (segment: MyClimbsSegment) => void;
  /** Undefined until known: the label then carries no number. */
  publishedCount: number | undefined;
  draftCount: number | undefined;
};

/** My climbs: Published | Drafts, each with its count. */
export function MyClimbsSegmentBar({ selected, onSelect, publishedCount, draftCount }: MyClimbsSegmentBarProps) {
  const { t } = useTranslation('playlists');
  const segmentOptions = useMemo(
    () => [
      {
        key: 'published' as const,
        label:
          publishedCount === undefined
            ? t('library.smart.createdClimbs.segment.published')
            : t('library.smart.createdClimbs.segment.publishedCount', { count: publishedCount }),
      },
      {
        key: 'drafts' as const,
        label:
          draftCount === undefined
            ? t('library.smart.createdClimbs.segment.drafts')
            : t('library.smart.createdClimbs.segment.draftsCount', { count: draftCount }),
      },
    ],
    [publishedCount, draftCount, t],
  );
  return (
    <View style={styles.segmentBar}>
      <SegmentedControl
        options={segmentOptions}
        selectedKey={selected}
        onSelect={onSelect}
        accessibilityLabel={t('library.smart.createdClimbs.segment.label')}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  segmentBar: {
    paddingHorizontal: spacing[4],
    paddingTop: spacing[2],
    paddingBottom: spacing[3],
  },
});
