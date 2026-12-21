import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import { getDatabaseHandle } from '../../db/connection';
import { useOfflineSchemaReady } from '../../db/use-offline-schema-ready';
import { readRejectedSpraySend } from '../../db/queries/rejected-spray-send';
import { useOutboxSummary } from '../../offline/outbox-store';
import { reportHandledError } from '../../lib/error-reporting';
import { Button } from '../Button';

type Props = { owner: string; onEdit: (tick: AscentFeedItem) => void };

export function LogbookGradeReminder({ owner, onEdit }: Props) {
  const { t } = useTranslation('climbs');
  const { t: tYou } = useTranslation('you');
  const ready = useOfflineSchemaReady();
  const db = ready ? getDatabaseHandle() : null;
  const summary = useOutboxSummary(db);
  const [entry, setEntry] = useState<AscentFeedItem | null>(null);
  useEffect(() => {
    setEntry(null);
    if (!db || !summary?.deadLetterCount) {
      return;
    }
    let disposed = false;
    void readRejectedSpraySend(db, owner)
      .then((tick) => {
        if (!disposed) {
          setEntry(tick);
        }
      })
      .catch((error) => reportHandledError(error, { tags: { source: 'logbook', op: 'read-rejected-spray-send' } }));
    return () => {
      disposed = true;
    };
  }, [owner, db, summary]);
  if (!entry || !db || !summary?.deadLetterCount) {
    return null;
  }
  return (
    <Button
      variant="text"
      title={t('mobile.tick.firstAscent')}
      onPress={() => onEdit({ ...entry, climbName: entry.climbName || tYou('mobile.logbook.editTitle') })}
    />
  );
}
