import { memo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { ActivityIndicator } from '../ActivityIndicator';
import { AuthFieldset } from '../AuthFieldset';
import { Button } from '../Button';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { InlineSheetError } from '../InlineSheetError';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import type { MoonBoardImportFailure } from '../../lib/moonboard-import/moonboard-import-api';
import {
  moonBoardImportDoneLogin,
  retryMinutesFor,
  type MoonBoardImportAction,
  type MoonBoardImportProgress,
  type MoonBoardImportStep,
} from '../../lib/moonboard-import/moonboard-import-flow';

/** Where the screen was opened from: the once-only invite, or the MoonBoard card in Connected apps. */
export type MoonBoardImportSource = 'invite' | 'settings';

export type MoonBoardImportViewProps = {
  source: MoonBoardImportSource;
  step: MoonBoardImportStep;
  progress: MoonBoardImportProgress | null;
  /** The last copy stopped before it finished, so the ready step asks to try again. */
  lastTryStopped: boolean;
  /** A MoonBoard account is linked, so the closed and relink steps can offer Unlink. */
  linked: boolean;
  username: string;
  password: string;
  onChangeUsername: (value: string) => void;
  onChangePassword: (value: string) => void;
  busy: MoonBoardImportAction | null;
  canConnect: boolean;
  /** The last call's failure, shown above the step's main button. */
  failure: MoonBoardImportFailure | null;
  onConnect: () => void;
  onRequest: () => void;
  onUnlink: () => void;
  onRetryLoad: () => void;
  onClose: () => void;
};

/** What the climber reads for a failure. Never echoes a server message. */
export function moonBoardImportFailureMessage(t: TFunction<'settings'>, failure: MoonBoardImportFailure): string {
  switch (failure.kind) {
    case 'wrong-login':
      return t('aurora.moonboard.logbookImport.errors.wrongLogin');
    case 'rate-limited':
      return t('aurora.moonboard.logbookImport.errors.rateLimited', { count: retryMinutesFor(failure) ?? 1 });
    case 'moonboard-unavailable':
      return t('aurora.moonboard.logbookImport.errors.moonboardUnavailable', { count: retryMinutesFor(failure) ?? 1 });
    case 'not-open':
      return t('aurora.moonboard.logbookImport.errors.notOpen');
    case 'not-linked':
      return t('aurora.moonboard.logbookImport.errors.notLinked');
    case 'signed-out':
      return t('aurora.moonboard.logbookImport.errors.signedOut');
    case 'network':
      return t('aurora.moonboard.logbookImport.errors.network');
    case 'failed':
      return t('aurora.moonboard.logbookImport.errors.failed');
  }
}

// Literal keys, so the orphan check can find every one.
function moonBoardImportProgressLine(t: TFunction<'settings'>, progress: MoonBoardImportProgress): string {
  switch (progress) {
    case 'queued':
      return t('aurora.moonboard.logbookImport.inProgress.queued');
    case 'copying':
      return t('aurora.moonboard.logbookImport.inProgress.copying');
    case 'retrying':
      return t('aurora.moonboard.logbookImport.inProgress.retrying');
  }
}

type LoginFormProps = Pick<
  MoonBoardImportViewProps,
  'username' | 'password' | 'onChangeUsername' | 'onChangePassword' | 'busy' | 'canConnect' | 'onConnect'
>;

function LoginForm({
  username,
  password,
  onChangeUsername,
  onChangePassword,
  busy,
  canConnect,
  onConnect,
}: LoginFormProps) {
  const { t } = useTranslation('settings');
  return (
    <View style={styles.form}>
      <AuthFieldset
        onSubmit={() => {
          if (canConnect) {
            onConnect();
          }
        }}
        fields={[
          // No textContentType or autofill hints: these are MoonBoard fields,
          // not the Boardsesh login.
          {
            key: 'username',
            testID: 'moonboard-import-username',
            label: t('aurora.moonboard.logbookImport.fields.username'),
            value: username,
            onChangeText: onChangeUsername,
            keyboardType: 'email-address',
            autoCapitalize: 'none',
            autoCorrect: false,
            autoComplete: 'off',
            editable: busy === null,
          },
          {
            key: 'password',
            testID: 'moonboard-import-password',
            label: t('aurora.moonboard.logbookImport.fields.password'),
            value: password,
            onChangeText: onChangePassword,
            secureTextEntry: true,
            autoCapitalize: 'none',
            autoCorrect: false,
            autoComplete: 'off',
            editable: busy === null,
            showLabel: t('aurora.moonboard.logbookImport.fields.showPassword'),
            hideLabel: t('aurora.moonboard.logbookImport.fields.hidePassword'),
          },
        ]}
      />
    </View>
  );
}

const Point = memo(function Point({ icon, text }: { icon: IconName; text: string }) {
  const { systemColors } = useTheme();
  return (
    <View style={styles.point}>
      <View style={styles.pointIcon} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <Icon name={icon} size={22} color={systemColors.accent} textVariant="subheadline" />
      </View>
      <Text variant="subheadline" color={systemColors.label} style={styles.pointText}>
        {text}
      </Text>
    </View>
  );
});

/**
 * "Bring your MoonBoard logbook, favorites and lists over": connect a MoonBoard account, then ask for
 * the once-off copy and follow it. Prop-driven so stories render every step;
 * `MoonBoardImportScreen` owns the calls and the state.
 *
 * Linking and copying are two taps on purpose. Connect only checks the login and
 * keeps it encrypted; nothing is copied until the climber taps "Copy everything over".
 */
export function MoonBoardImportView({
  source,
  step,
  progress,
  lastTryStopped,
  linked,
  username,
  password,
  onChangeUsername,
  onChangePassword,
  busy,
  canConnect,
  failure,
  onConnect,
  onRequest,
  onUnlink,
  onRetryLoad,
  onClose,
}: MoonBoardImportViewProps) {
  const { t } = useTranslation('settings');
  const { systemColors, brandColors } = useTheme();
  const insets = useSafeAreaInsets();
  const errorMessage = failure ? moonBoardImportFailureMessage(t, failure) : null;
  const loginForm = (
    <LoginForm
      username={username}
      password={password}
      onChangeUsername={onChangeUsername}
      onChangePassword={onChangePassword}
      busy={busy}
      canConnect={canConnect}
      onConnect={onConnect}
    />
  );
  const resolveUnlinkButton = () => {
    if (
      step === 'ready' ||
      step === 'in-progress' ||
      step === 'done' ||
      (linked && (step === 'closed' || step === 'relink'))
    ) {
      return (
        <Button
          testID="moonboard-import-unlink"
          title={t('aurora.moonboard.logbookImport.unlink')}
          variant="text"
          role="destructive"
          size="medium"
          disabled={busy !== null}
          loading={busy === 'unlink'}
          onPress={onUnlink}
        />
      );
    }
    return null;
  };
  const unlinkButton = resolveUnlinkButton();

  return (
    <View
      testID="moonboard-import-screen"
      style={[styles.root, { backgroundColor: systemColors.groupedBackground, paddingTop: insets.top }]}
    >
      <SheetTopBar
        title=""
        leading={
          // The invite's way out is a decline ("Not now"); from Settings it is a plain close.
          source === 'invite' && step === 'connect'
            ? { kind: 'cancel', label: t('aurora.moonboard.logbookImport.notNow'), onPress: onClose }
            : { kind: 'close', onPress: onClose, accessibilityLabel: t('aurora.moonboard.logbookImport.close') }
        }
      />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, spacing[4]) + spacing[4] }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
      >
        {step === 'loading' ? (
          <View style={styles.centered} accessibilityLabel={t('aurora.moonboard.logbookImport.loading')}>
            <ActivityIndicator size="large" />
          </View>
        ) : null}

        {step === 'load-failed' ? (
          <>
            <Text variant="title2" accessibilityRole="header">
              {t('aurora.moonboard.logbookImport.title')}
            </Text>
            <Text variant="body" color={systemColors.secondaryLabel}>
              {errorMessage ?? t('aurora.moonboard.logbookImport.loadFailed')}
            </Text>
            <Button
              testID="moonboard-import-retry"
              title={t('aurora.moonboard.logbookImport.retry')}
              variant="filled"
              size="large"
              onPress={onRetryLoad}
            />
          </>
        ) : null}

        {step === 'closed' ? (
          <>
            <Text variant="title1" accessibilityRole="header">
              {t('aurora.moonboard.logbookImport.title')}
            </Text>
            <Text variant="body" color={systemColors.secondaryLabel}>
              {t('aurora.moonboard.logbookImport.intro')}
            </Text>
            <Text testID="moonboard-import-closed" variant="headline" color={systemColors.label}>
              {t('aurora.moonboard.logbookImport.errors.notOpen')}
            </Text>
            <Button
              testID="moonboard-import-close"
              title={t('aurora.moonboard.logbookImport.close')}
              variant="filled"
              size="large"
              onPress={onClose}
            />
            {unlinkButton}
          </>
        ) : null}

        {step === 'relink' ? (
          <>
            <Text variant="title1" accessibilityRole="header">
              {t('aurora.moonboard.logbookImport.relink.title')}
            </Text>
            <Text variant="body" color={systemColors.secondaryLabel}>
              {t('aurora.moonboard.logbookImport.relink.body')}
            </Text>
            {loginForm}
            <InlineSheetError message={errorMessage} visible={errorMessage !== null} scope="moonboard-import" />
            <Button
              testID="moonboard-import-relink"
              title={t('aurora.moonboard.logbookImport.relink.submit')}
              variant="filled"
              size="large"
              disabled={!canConnect}
              loading={busy === 'link' || busy === 'request'}
              onPress={onConnect}
            />
            {unlinkButton}
          </>
        ) : null}

        {step === 'connect' ? (
          <>
            <Text variant="title1" accessibilityRole="header">
              {t('aurora.moonboard.logbookImport.title')}
            </Text>
            <Text variant="body" color={systemColors.secondaryLabel}>
              {t('aurora.moonboard.logbookImport.intro')}
            </Text>
            <View style={styles.points}>
              <Point icon="lock" text={t('aurora.moonboard.logbookImport.points.login')} />
              <Point icon="clock" text={t('aurora.moonboard.logbookImport.points.once')} />
              <Point icon="link" text={t('aurora.moonboard.logbookImport.points.unlink')} />
            </View>
            {loginForm}
            <InlineSheetError message={errorMessage} visible={errorMessage !== null} scope="moonboard-import" />
            <Button
              testID="moonboard-import-connect"
              title={t('aurora.moonboard.logbookImport.connect')}
              variant="filled"
              size="large"
              disabled={!canConnect}
              loading={busy === 'link'}
              onPress={onConnect}
            />
            <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.disclaimer}>
              {t('aurora.moonboard.logbookImport.disclaimer')}
            </Text>
          </>
        ) : null}

        {step === 'ready' ? (
          <>
            <View style={styles.statusIcon}>
              <Icon name="checkmark.circle.fill" size={44} color={brandColors.success} />
            </View>
            <Text variant="title1" accessibilityRole="header">
              {t('aurora.moonboard.logbookImport.ready.title')}
            </Text>
            <Text variant="body" color={systemColors.secondaryLabel}>
              {lastTryStopped
                ? t('aurora.moonboard.logbookImport.ready.stopped')
                : t('aurora.moonboard.logbookImport.ready.body')}
            </Text>
            <InlineSheetError message={errorMessage} visible={errorMessage !== null} scope="moonboard-import" />
            <Button
              testID="moonboard-import-request"
              title={t('aurora.moonboard.logbookImport.ready.request')}
              variant="filled"
              size="large"
              disabled={busy !== null}
              loading={busy === 'request'}
              onPress={onRequest}
            />
            {unlinkButton}
          </>
        ) : null}

        {step === 'in-progress' ? (
          <>
            <View style={styles.statusIcon}>
              <Icon name="clock" size={44} color={systemColors.secondaryLabel} />
            </View>
            <Text variant="title1" accessibilityRole="header">
              {t('aurora.moonboard.logbookImport.inProgress.title')}
            </Text>
            {progress ? (
              <Text variant="headline" color={systemColors.label}>
                {moonBoardImportProgressLine(t, progress)}
              </Text>
            ) : null}
            <Text variant="body" color={systemColors.secondaryLabel}>
              {t('aurora.moonboard.logbookImport.inProgress.body')}
            </Text>
            <InlineSheetError message={errorMessage} visible={errorMessage !== null} scope="moonboard-import" />
            <Button
              testID="moonboard-import-close"
              title={t('aurora.moonboard.logbookImport.done.close')}
              variant="filled"
              size="large"
              onPress={onClose}
            />
            {unlinkButton}
          </>
        ) : null}

        {step === 'done' ? (
          <>
            <View style={styles.statusIcon}>
              <Icon name="checkmark.circle.fill" size={44} color={brandColors.success} />
            </View>
            <Text variant="title1" accessibilityRole="header">
              {t('aurora.moonboard.logbookImport.done.title')}
            </Text>
            <Text variant="body" color={systemColors.secondaryLabel}>
              {moonBoardImportDoneLogin(linked) === 'deleted'
                ? t('aurora.moonboard.logbookImport.done.loginDeleted')
                : t('aurora.moonboard.logbookImport.done.body')}
            </Text>
            <InlineSheetError message={errorMessage} visible={errorMessage !== null} scope="moonboard-import" />
            <Button
              testID="moonboard-import-close"
              title={t('aurora.moonboard.logbookImport.done.close')}
              variant="filled"
              size="large"
              onPress={onClose}
            />
            {unlinkButton}
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  content: {
    paddingHorizontal: spacing[5],
    paddingTop: spacing[2],
    gap: spacing[4],
  },
  centered: {
    paddingVertical: spacing[16],
    alignItems: 'center',
  },
  points: {
    gap: spacing[4],
    marginVertical: spacing[2],
  },
  point: {
    flexDirection: 'row',
    gap: spacing[3],
    alignItems: 'flex-start',
  },
  pointIcon: {
    width: 28,
    alignItems: 'center',
    paddingTop: 1,
  },
  pointText: {
    flex: 1,
  },
  form: {
    gap: spacing[3],
  },
  statusIcon: {
    marginTop: spacing[4],
  },
  disclaimer: {
    textAlign: 'center',
  },
});
