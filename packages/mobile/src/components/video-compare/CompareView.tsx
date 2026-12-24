import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ComparedVideo } from '../../lib/video-compare/comparison';
import { spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { CompareAlone } from './CompareAlone';
import { CompareTogether, type CompareBodyProps } from './CompareTogether';
import { CompareTopBar, type CompareMenuAction } from './CompareTopBar';

export type CompareViewProps = CompareBodyProps & {
  title: string;
  subtitle: string | null;
  onClose: () => void;
};

/** Mirrors the crop as well, so whoever was in the frame stays in it. */
const flip = ({ flipped, crop, ...video }: ComparedVideo): ComparedVideo => ({
  ...video,
  flipped: !flipped,
  crop: { ...crop, x: 1 - crop.x },
});

/** Two videos of one climb. Both at once, or one at a time on a phone that can't manage two. */
export function CompareView({ title, subtitle, onClose, ...body }: CompareViewProps) {
  const { t } = useTranslation('video');
  const insets = useSafeAreaInsets();
  const [oneAtATime, setOneAtATime] = useState(false);
  const fallBack = useCallback(() => setOneAtATime(true), []);
  const { comparison, names, onChange } = body;
  const { videos } = comparison;
  const menu = useMemo<CompareMenuAction[]>(
    () =>
      (['a', 'b'] as const).map((side) => ({
        label: t('compare.flip', { name: names[side] }),
        systemIcon: 'arrow.left.and.right.righttriangle.left.righttriangle.right',
        selected: videos[side].flipped,
        onSelect: () => onChange({ videos: { ...videos, [side]: flip(videos[side]) } }),
      })),
    [t, names, videos, onChange],
  );
  return (
    <View style={[styles.page, { paddingTop: insets.top, paddingBottom: Math.max(insets.bottom, spacing[2]) }]}>
      <CompareTopBar title={title} subtitle={subtitle} menu={menu} onClose={onClose} />
      {oneAtATime ? <CompareAlone {...body} /> : <CompareTogether {...body} onFailed={fallBack} />}
    </View>
  );
}

const styles = StyleSheet.create({ page: { flex: 1, backgroundColor: storyColors.ground } });
