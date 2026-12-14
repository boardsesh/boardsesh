// The steps of the "Bring your logbook" route that hold their own state: the
// sign-in form, the file import and the notification switch. Each mounts only
// while its step shows, keyed by brand, so leaving a step forgets what was typed.
import { useCallback, useEffect, useState } from 'react';
import { Linking } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useToast } from '../../providers/toast-provider';
import { buildKilterDataRequestMailto } from '../../lib/integrations/aurora-file-import';
import { canSubmitSignIn, retryAtFor } from '../../lib/logbook-import/logbook-import-errors';
import type { AuroraImportBrand, ImportPill, LogbookImportBrand } from '../../lib/logbook-import/logbook-import-model';
import { readNotifyState, turnOnNotify, type NotifyState } from '../../lib/logbook-import/logbook-import-notify';
import { useAuroraFileImport } from '../../lib/logbook-import/use-aurora-file-import';
import { useCountdownNow } from '../../lib/logbook-import/use-countdown-now';
import { useLogbookSignIn } from '../../lib/logbook-import/use-logbook-sign-in';
import { LogbookFilePage } from './LogbookFilePage';
import { LogbookSignInPage } from './LogbookSignInPage';
import { OnTheirWayPage } from './OnTheirWayPage';

export function SignInStep({
  brand,
  moonBoardImportEnabled,
  onStarted,
  onCancel,
  onUseFile,
}: {
  brand: LogbookImportBrand;
  moonBoardImportEnabled: boolean;
  onStarted: (brand: LogbookImportBrand) => void;
  onCancel: () => void;
  onUseFile: () => void;
}) {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, submit, fieldsEdited } = useLogbookSignIn({ moonBoardImportEnabled });
  const now = useCountdownNow(retryAtFor(error));
  const canSubmit = canSubmitSignIn({ identifier, password, busy, error, now });

  const handleSubmit = useCallback(() => {
    if (!canSubmit) {
      return;
    }
    // Cleared now, whatever the answer: a wrong password is typed again.
    const submittedPassword = password;
    setPassword('');
    void submit(brand, identifier, submittedPassword).then((started) => {
      if (started) {
        onStarted(brand);
      }
    });
  }, [brand, canSubmit, identifier, onStarted, password, submit]);

  const handleChangeIdentifier = useCallback(
    (value: string) => {
      setIdentifier(value);
      fieldsEdited();
    },
    [fieldsEdited],
  );
  const handleChangePassword = useCallback(
    (value: string) => {
      setPassword(value);
      fieldsEdited();
    },
    [fieldsEdited],
  );

  return (
    <LogbookSignInPage
      brand={brand}
      identifier={identifier}
      password={password}
      onChangeIdentifier={handleChangeIdentifier}
      onChangePassword={handleChangePassword}
      busy={busy}
      error={error}
      now={now}
      canSubmit={canSubmit}
      onSubmit={handleSubmit}
      onCancel={onCancel}
      onUseFile={onUseFile}
    />
  );
}

export function FileStep({
  brand,
  onBack,
  onDone,
}: {
  brand: AuroraImportBrand;
  onBack: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation('settings');
  const { showToast } = useToast();
  const { phase, pickFile, confirmImport } = useAuroraFileImport(brand);
  // Only Kilter's old app has an email we know asks Aurora for the file.
  const askForKilterFile = useCallback(() => {
    void Linking.openURL(buildKilterDataRequestMailto(t)).catch(() => {
      showToast(t('aurora.mobile.requestDataFailed'), 'error');
    });
  }, [showToast, t]);
  return (
    <LogbookFilePage
      brand={brand}
      phase={phase}
      onAskForFile={brand === 'kilter' ? askForKilterFile : undefined}
      onPickFile={pickFile}
      onImport={confirmImport}
      onBack={onBack}
      onDone={onDone}
    />
  );
}

export function OnTheirWayStep({
  brand,
  pill,
  onAddAnother,
  onDone,
}: {
  brand: LogbookImportBrand;
  pill: ImportPill;
  onAddAnother: () => void;
  onDone: () => void;
}) {
  const [notify, setNotify] = useState<NotifyState>('hidden');
  useEffect(() => {
    let cancelled = false;
    void readNotifyState().then((state) => {
      if (!cancelled) {
        setNotify(state);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const handleNotifyChange = useCallback((next: boolean) => {
    if (!next) {
      return;
    }
    // On at once, so the switch answers the tap; the system prompt decides.
    setNotify('on');
    void turnOnNotify().then(setNotify);
  }, []);
  return (
    <OnTheirWayPage
      brand={brand}
      pill={pill}
      notify={notify}
      onNotifyChange={handleNotifyChange}
      onAddAnother={onAddAnother}
      onDone={onDone}
    />
  );
}
