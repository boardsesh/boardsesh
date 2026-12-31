import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Archive } from '../../../lib/attempts/use-archive';
import { formatStorageSize } from '../../../lib/format-storage-size';
import { useConfirm } from '../../../providers/dialog-provider';
import type { MoreSection, MoreRow } from '../../MoreForm.types';
import { type PersonalAction, personalWords, setPersonalFailure, usePersonalStatus } from './personal-status';

/** The OS owns transfer details. Show only our fixed status vocabulary, even on a picker error. */
export function usePersonalStorage(archive: Archive | null, reclaimable: number): MoreSection | null {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const confirm = useConfirm();
  const [working, setWorking] = useState<{ archive: Archive; disconnecting: boolean } | null>(null);
  const inFlight = useRef<typeof working>(null);
  const { status, failedAction } = usePersonalStatus(archive);
  const sync = archive?.sync;
  if (!archive || !sync || !status) {
    return null;
  }
  const busy = working?.archive === archive;
  const note = process.env.EXPO_OS === 'ios' ? t('personal.icloud') : t('personal.folder');
  const isCurrent = () => archive.current() && archive.sync === sync;

  const action = (key: PersonalAction, label: string, message?: string): MoreRow => ({
    key,
    kind: 'button',
    label,
    disabled: key === 'disconnect' ? busy && working.disconnecting : busy || sync.status === 'active',
    emphasis: key === 'disconnect' ? 'subtle' : 'primary',
    onPress: async () => {
      if (
        !isCurrent() ||
        (inFlight.current?.archive === archive && (key !== 'disconnect' || inFlight.current.disconnecting))
      ) {
        return;
      }
      const operation = { archive, disconnecting: key === 'disconnect' };
      inFlight.current = operation;
      setWorking(operation);
      try {
        if (
          message &&
          !(await confirm({ title: label, message, confirmLabel: label, cancelLabel: common('actions.cancel') }))
        ) {
          return;
        }
        if (isCurrent() && inFlight.current === operation) {
          setPersonalFailure(archive, null);
          await sync[key]();
        }
      } catch {
        if (isCurrent() && inFlight.current === operation) {
          setPersonalFailure(archive, key);
        }
      } finally {
        if (inFlight.current === operation) {
          inFlight.current = null;
          setWorking(null);
        }
      }
    },
  });
  const rows: MoreRow[] = [
    { kind: 'info', key: 'status', label: t('personal.sync'), body: personalWords(common, status) },
  ];
  if (sync.enabled) {
    if (reclaimable > 0) {
      rows.push({
        kind: 'value',
        key: 'reclaimable',
        label: t('personal.reclaimable'),
        value: formatStorageSize(reclaimable),
      });
    }
    rows.push(action('retry', t('personal.retry')));
  }
  if (!sync.enabled || status === 'permission' || status === 'unavailable' || status === 'failed') {
    rows.push(
      action(
        'connect',
        sync.enabled ? t('personal.reconnect') : t('personal.connect'),
        [t('personal.consent'), note].join('\n\n'),
      ),
    );
  }
  // Disconnect stops transfers before saving consent. A failed write still needs a way to save it.
  if (sync.enabled || sync.status === 'active' || failedAction === 'disconnect') {
    rows.push(action('disconnect', t('personal.disconnect'), t('personal.stop')));
  }
  return { key: 'personal', title: t('storage.provider'), rows, footer: note };
}
