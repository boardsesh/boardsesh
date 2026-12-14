import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { ArtRow } from '../ArtRow';
import { AuthFieldset } from '../AuthFieldset';
import { InsetGroupedList } from '../InsetGroupedList';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';
import { useTheme } from '../../providers/theme-provider';
import { offersFileInstead, type SignInError } from '../../lib/logbook-import/logbook-import-errors';
import {
  rowKeyForBrand,
  type ListRowKey,
  type LogbookImportBrand,
} from '../../lib/logbook-import/logbook-import-model';
import {
  brandName,
  identifierLabel,
  signInBody,
  signInErrorMessage,
  trustLine,
  worksWithLine,
} from './logbook-import-copy';
import { IconTile, LogbookImportPage, TrustLine, logbookImportStyles } from './logbook-import-chrome';
import { LogbookImportBrandArt } from './LogbookImportBrandArt';

export type LogbookSignInPageProps = {
  brand: LogbookImportBrand;
  identifier: string;
  password: string;
  onChangeIdentifier: (value: string) => void;
  onChangePassword: (value: string) => void;
  busy: boolean;
  error: SignInError | null;
  /** The clock a wait counts down against; the screen ticks it once a second. */
  now: number;
  canSubmit: boolean;
  onSubmit: () => void;
  onCancel: () => void;
  onUseFile: () => void;
  onArtReady?: (row: ListRowKey) => void;
  onArtError?: (error: unknown) => void;
};

/**
 * Sign in to one board. "Copy" trails the top bar; what we keep with the login
 * and the compatibility line follow the fields; an error sits under the fields.
 */
export function LogbookSignInPage({
  brand,
  identifier,
  password,
  onChangeIdentifier,
  onChangePassword,
  busy,
  error,
  now,
  canSubmit,
  onSubmit,
  onCancel,
  onUseFile,
  onArtReady,
  onArtError,
}: LogbookSignInPageProps) {
  const { t } = useTranslation('settings');
  const { systemColors } = useTheme();
  const boardName = brandName(brand);
  return (
    <LogbookImportPage
      testID="import-logbook-sign-in"
      topBar={
        <SheetTopBar
          title={boardName}
          leading={{ kind: 'cancel', onPress: onCancel, disabled: busy }}
          trailing={{
            label: t('importLogbook.signIn.copy'),
            kind: 'send',
            prominent: true,
            onPress: onSubmit,
            disabled: !canSubmit,
            loading: busy,
          }}
        />
      }
    >
      <View style={logbookImportStyles.centredHeader}>
        <LogbookImportBrandArt row={rowKeyForBrand(brand)} size={88} onArtReady={onArtReady} onArtError={onArtError} />
        <Text variant="title1" accessibilityRole="header" style={logbookImportStyles.centredText}>
          {t('importLogbook.signIn.heading', { boardName })}
        </Text>
        <Text variant="body" color={systemColors.secondaryLabel} style={logbookImportStyles.centredText}>
          {signInBody(t, brand)}
        </Text>
      </View>
      <AuthFieldset
        onSubmit={() => {
          if (canSubmit) {
            onSubmit();
          }
        }}
        fields={[
          // No autofill hints: these are the board's fields, not the Boardsesh login.
          {
            key: 'identifier',
            testID: 'import-logbook-identifier',
            label: identifierLabel(t, brand),
            value: identifier,
            onChangeText: onChangeIdentifier,
            keyboardType: brand === 'kilter' ? 'email-address' : 'default',
            autoCapitalize: 'none',
            autoCorrect: false,
            autoComplete: 'off',
            editable: !busy,
          },
          {
            key: 'password',
            testID: 'import-logbook-password',
            label: t('importLogbook.signIn.password', { boardName }),
            value: password,
            onChangeText: onChangePassword,
            secureTextEntry: true,
            autoCapitalize: 'none',
            autoCorrect: false,
            autoComplete: 'off',
            editable: !busy,
            showLabel: t('importLogbook.signIn.showPassword'),
            hideLabel: t('importLogbook.signIn.hidePassword'),
          },
        ]}
      />
      {error ? (
        <TrustLine icon="error" tone="error">
          {signInErrorMessage(t, error, brand, now)}
        </TrustLine>
      ) : null}
      <TrustLine icon="lock">{trustLine(t, brand)}</TrustLine>
      <TrustLine icon="info">{worksWithLine(t, brand)}</TrustLine>
      {offersFileInstead(brand, error) ? (
        <View style={logbookImportStyles.list}>
          <InsetGroupedList>
            <ArtRow
              testID="import-logbook-use-file"
              art={<IconTile name="doc.text" />}
              artSize="regular"
              title={t('importLogbook.signIn.useFile')}
              subtitle={t('importLogbook.signIn.useFileDetail', { boardName })}
              accessory="chevron"
              onPress={onUseFile}
            />
          </InsetGroupedList>
        </View>
      ) : null}
    </LogbookImportPage>
  );
}
