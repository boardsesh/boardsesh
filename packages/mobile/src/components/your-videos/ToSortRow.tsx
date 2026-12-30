import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { ArtRow } from '../ArtRow';
import { Icon } from '../Icon';
import { InsetGroupedCell } from '../InsetGroupedCell';

type ToSortRowProps = {
  count: number;
  /** Null while something else is going on. The row stays, so nothing under it moves. */
  onOpen: (() => void) | null;
};

/** The one way to every video that has no climb or result yet. */
export const ToSortRow = memo(function ToSortRow({ count, onOpen }: ToSortRowProps) {
  const { t } = useTranslation('video');
  const { systemColors } = useTheme();
  return (
    <InsetGroupedCell position="only">
      <ArtRow
        art={<Icon name="queue" size={22} color={systemColors.accent} />}
        artSize="regular"
        title={t('bulk.run.needLookAlone', { count })}
        accessory="chevron"
        onPress={onOpen ?? undefined}
        testID="videos-to-sort"
      />
    </InsetGroupedCell>
  );
});
