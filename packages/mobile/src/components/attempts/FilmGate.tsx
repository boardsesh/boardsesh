import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PhotosIntro } from './PhotosIntro';

type ViewProps = { busy: boolean; onContinue: () => void; onClose: () => void };

export function FilmGateView({ busy, onContinue, onClose }: ViewProps) {
  const { t } = useTranslation('video');
  return (
    <PhotosIntro
      doing={t('attempts.title')}
      title={t('filmed.introTitle')}
      lines={[t('filmed.intro'), t('filmed.introPrivate'), t('linking.introAsks')]}
      busy={busy}
      onContinue={onContinue}
      onClose={onClose}
      testID="film-continue"
    />
  );
}

/** Once, after the first videos were filmed. Before that there would be nothing to save. */
export function FilmGate({ onAnswer }: { onAnswer: (isFine: boolean) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const answered = useRef(false);
  const answer = (isFine: boolean) => {
    if (!answered.current) {
      answered.current = true;
      setBusy(true);
      void onAnswer(isFine);
    }
  };
  return <FilmGateView busy={busy} onContinue={() => answer(true)} onClose={() => answer(false)} />;
}
