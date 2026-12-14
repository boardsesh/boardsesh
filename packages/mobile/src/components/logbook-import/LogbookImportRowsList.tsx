import { useTranslation } from 'react-i18next';
import type { LogbookImportStatus } from '@boardsesh/graphql/operations';
import { ArtRow } from '../ArtRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { StatusPill } from '../StatusPill';
import { statusForRow, type ListRowKey } from '../../lib/logbook-import/logbook-import-model';
import { brandName, pillProps } from './logbook-import-copy';
import { LogbookImportBrandArt } from './LogbookImportBrandArt';

export type LogbookImportRowsListProps = {
  /** In display order. */
  rows: readonly ListRowKey[];
  /** Where each brand's copy stands; undefined draws no pills. */
  imports: readonly LogbookImportStatus[] | undefined;
  onPressRow: (row: ListRowKey) => void;
  onArtReady?: (row: ListRowKey) => void;
  onArtError?: (error: unknown) => void;
};

/**
 * One row per brand Boardsesh can bring a logbook over from, each with its art,
 * what the copy brings and, once started, where it stands. Shared by the
 * `/import-logbook` list and the onboarding page that asks before the first
 * board pick, so both draw the same rows.
 */
export function LogbookImportRowsList({
  rows,
  imports,
  onPressRow,
  onArtReady,
  onArtError,
}: LogbookImportRowsListProps) {
  const { t } = useTranslation('settings');
  const subtitleFor = (row: ListRowKey, linked: boolean): string => {
    switch (row) {
      case 'kilter':
      case 'tension':
        return linked ? t('importLogbook.rows.linkedKeepsComing') : t('importLogbook.rows.keepsComing');
      case 'moonboard':
        return t('importLogbook.rows.copiedOnce');
      case 'other':
        return t('importLogbook.rows.otherBrands');
    }
  };
  return (
    <InsetGroupedList>
      {rows.map((row) => {
        const status = statusForRow(row, imports);
        const linked = status !== null && status.pill.kind !== 'sign-in-again';
        return (
          <ArtRow
            key={row}
            testID={`import-logbook-row-${row}`}
            art={<LogbookImportBrandArt row={row} size="regular" onArtReady={onArtReady} onArtError={onArtError} />}
            artSize="regular"
            title={row === 'other' ? t('importLogbook.rows.other') : brandName(row)}
            subtitle={subtitleFor(row, linked)}
            status={status ? <StatusPill {...pillProps(t, status.pill)} /> : undefined}
            accessory="chevron"
            onPress={() => onPressRow(row)}
          />
        );
      })}
    </InsetGroupedList>
  );
}
