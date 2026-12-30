import { memo, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isImportWizardOn } from '../../lib/attempts/import-pipeline/flag';
import { importPipeline } from '../../lib/attempts/import-pipeline/pipeline';
import { useArchiveRevision, type Archive } from '../../lib/attempts/use-archive';
import { useTheme } from '../../providers/theme-provider';
import { ArtRow } from '../ArtRow';
import { Icon } from '../Icon';
import { InsetGroupedCell } from '../InsetGroupedCell';

/** How many videos the last import filed by itself that can still be taken back. Zero without its pages. */
export function useFiledCount(archive: Archive | null) {
  const revision = useArchiveRevision();
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!archive || !isImportWizardOn()) {
      setCount(0);
      return;
    }
    let isHere = true;
    void importPipeline.filedForYou().then((filed) => {
      if (isHere && archive.current()) {
        setCount(filed.length);
      }
    });
    return () => {
      isHere = false;
    };
  }, [archive, revision]);
  return count;
}

type Props = {
  count: number;
  /** Null while something else is going on. The row stays, so nothing under it moves. */
  onOpen: (() => void) | null;
};

/** The way to what the last import filed, with why and Undo. */
export const FiledForYouRow = memo(function FiledForYouRow({ count, onOpen }: Props) {
  const { t } = useTranslation('video');
  const { systemColors } = useTheme();
  return (
    <InsetGroupedCell position="only">
      <ArtRow
        art={<Icon name="tick" size={22} color={systemColors.accent} />}
        artSize="regular"
        title={t('wizard.done.filed', { count })}
        accessory="chevron"
        onPress={onOpen ?? undefined}
        testID="videos-filed"
      />
    </InsetGroupedCell>
  );
});
