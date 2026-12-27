import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useWindowDimensions } from 'react-native';
import type { LibraryAccess } from '../../../modules/video-intake/src/library-contract';
import { openAppSettings } from '../../lib/open-app-settings';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { ImportPreview } from './ImportPreview';
import { isLargeText } from './review-metrics';
import { PhotosIntro } from './PhotosIntro';
import type { ImportGateState } from './use-import-gate';
import { usePhotoAccess } from './use-photo-access';

type ViewProps = {
  access: LibraryAccess;
  busy: boolean;
  notice: string | null;
  /** Where the screen has room for it. */
  preview: ReactNode;
  onContinue: () => void;
  onSettings: () => void;
  onClose: () => void;
};

/** What the import makes of their videos, where those stay, and what the phone asks next. */
export function ImportGateView({ access, busy, notice, preview, onContinue, onSettings, onClose }: ViewProps) {
  const { t } = useTranslation('video');
  const { height, fontScale } = useWindowDimensions();
  const isOff = access === 'denied' || access === 'blocked';
  const words = () => {
    if (isOff) {
      return [t('linking.introOffTitle'), t('linking.introOff'), t('linking.introOffPrivate')];
    }
    const asks = access === 'unasked' ? [t('linking.introAsks')] : [];
    return [t('linking.introTitle'), t('linking.introLinks'), t('linking.introPrivate'), ...asks];
  };
  const [title, ...lines] = words();
  // The words come first, so the picture goes where both would not fit.
  const hasRoom = !isLargeText(fontScale) && height >= 600;
  return (
    <PhotosIntro
      doing={t('attempts.import')}
      title={title}
      lines={lines}
      preview={hasRoom ? preview : null}
      busy={busy}
      notice={notice}
      onContinue={onContinue}
      onClose={onClose}
      testID="import-continue"
    >
      {access === 'denied' ? (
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
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const working = useRef(false);
  const start = async () => {
    if (working.current) {
      return;
    }
    working.current = true;
    setBusy(true);
    setNotice(null);
    // The phone's own screen didn't open.
    const words = await gate.start().then(
      () => null,
      () => t('bulk.arriving.noPicker'),
    );
    working.current = false;
    setBusy(false);
    setNotice(words);
  };
  return (
    <ImportGateView
      access={now ?? step.access}
      busy={busy}
      notice={notice}
      preview={<ImportPreview />}
      onContinue={() => void start()}
      onSettings={() => void openAppSettings()}
      onClose={gate.leave}
    />
  );
}
