import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LibraryAccess } from '../../../modules/video-intake/src/library-contract';
import { openAppSettings } from '../../lib/open-app-settings';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { PhotosIntro } from './PhotosIntro';
import type { ImportGateState } from './use-import-gate';
import { usePhotoAccess } from './use-photo-access';

type ViewProps = {
  screen: 'intro' | 'limited';
  access: LibraryAccess;
  busy: boolean;
  notice: string | null;
  onContinue: () => void;
  onChoose: () => void;
  onPick: () => void;
  onSettings: () => void;
  onClose: () => void;
};

/** What happens to their videos, and what the phone asks next. */
export function ImportGateView(props: ViewProps) {
  const { screen, access, busy, notice, onContinue, onChoose, onPick, onSettings, onClose } = props;
  const { t } = useTranslation('video');
  const isIntro = screen === 'intro';
  const isOff = access === 'denied' || access === 'blocked';
  const words = () => {
    if (!isIntro) {
      return [t('linking.limitedTitle'), t('linking.limitedBody'), t('linking.limitedWarning')];
    }
    if (isOff) {
      return [t('linking.introOffTitle'), t('linking.introOff'), t('linking.introPrivate')];
    }
    const asks = access === 'unasked' ? [t('linking.introAsks')] : [];
    return [t('linking.introTitle'), t('linking.introLinks'), t('linking.introPrivate'), ...asks];
  };
  const [title, ...lines] = words();
  return (
    <PhotosIntro
      doing={t('attempts.import')}
      title={title}
      lines={lines}
      busy={busy}
      notice={notice}
      onContinue={isIntro ? onContinue : undefined}
      onClose={onClose}
      testID="import-continue"
    >
      {isIntro ? null : (
        <InsetGroupedList separatorInset="gutter">
          <InsetGroupedActionRow
            label={t('linking.chooseNew')}
            onPress={onChoose}
            loading={busy}
            testID="import-choose-new"
          />
          <InsetGroupedActionRow label={t('linking.pick')} onPress={onPick} disabled={busy} testID="import-pick" />
          <InsetGroupedActionRow label={t('linking.giveAll')} onPress={onSettings} disabled={busy} />
        </InsetGroupedList>
      )}
      {isIntro && access === 'denied' ? (
        <InsetGroupedList separatorInset="gutter">
          <InsetGroupedActionRow label={t('linked.openSettings')} onPress={onSettings} disabled={busy} />
        </InsetGroupedList>
      ) : null}
    </PhotosIntro>
  );
}

export function ImportGate({ gate, step }: { gate: ImportGateState; step: NonNullable<ImportGateState['step']> }) {
  const { t } = useTranslation('video');
  const { access: now } = usePhotoAccess();
  const access = now ?? step.access;
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const working = useRef(false);
  const { pick } = gate;
  const mayPick = step.screen === 'limited' && access === 'all';
  useEffect(() => {
    // They gave access to everything in Settings, so this screen has nothing left to say.
    if (mayPick) {
      pick();
    }
  }, [mayPick, pick]);
  const run = async (work: () => Promise<string | null>) => {
    if (working.current) {
      return;
    }
    working.current = true;
    setBusy(true);
    setNotice(null);
    // The phone's own screen didn't open.
    const words = await work().catch(() => t('bulk.arriving.noPicker'));
    working.current = false;
    setBusy(false);
    setNotice(words);
  };
  return (
    <ImportGateView
      screen={step.screen}
      access={access}
      busy={busy}
      notice={notice}
      onContinue={() => void run(() => gate.start().then(() => null))}
      onChoose={() => void run(async () => ((await gate.chooseNew()) ? null : t('linking.noneNew')))}
      onPick={pick}
      onSettings={() => void openAppSettings()}
      onClose={gate.leave}
    />
  );
}
