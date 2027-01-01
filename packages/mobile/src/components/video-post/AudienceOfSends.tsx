import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { PrivacyAudience } from '@boardsesh/graphql/operations/privacy';
import { useConnectivity } from '../../lib/connectivity/use-connectivity';
import { usePrivacySettings } from '../../lib/graphql/hooks/use-privacy';
import { useTheme } from '../../providers/theme-provider';
import { AudiencePicker, SOCIAL_AUDIENCES } from '../privacy/AudiencePicker';
import { Text } from '../Text';
import type { LogAudience } from './audience';
import type { LogToPost } from './use-log-to-post';

type OneLog = { audience: LogAudience; picker: LogToPost['picker'] };

type AudienceOfSendsProps = {
  /** The ticked ones. */
  logs: readonly OneLog[];
  isSaving: boolean;
  hasFailed: boolean;
  onPick: (audience: PrivacyAudience) => void;
};

/** Who can see the logs of several sends, asked once. */
export function AudienceOfSends({ logs, isSaving, hasFailed, onPick }: AudienceOfSendsProps) {
  const { t } = useTranslation('settings');
  const { brandColors } = useTheme();
  const { data: settings } = usePrivacySettings();
  const { effectiveOffline } = useConnectivity();
  const audience = logs[0]?.audience;
  if (!audience || audience === 'unknown') {
    return null;
  }
  const hasSavedLog = logs.some(({ picker }) => picker?.kind === 'log');
  const isStale = logs.some(({ picker }) => picker?.kind === 'new' && picker.privacy.revisionChanged);
  return (
    <View>
      {isStale ? <Text accessibilityRole="alert">{t('privacy.revisionChanged')}</Text> : null}
      <AudiencePicker
        audience={audience}
        options={SOCIAL_AUDIENCES}
        confirmPublic={hasSavedLog || settings?.isPrivate}
        reconfirmPublic={hasSavedLog || isStale}
        disabled={isSaving || (effectiveOffline && hasSavedLog)}
        defaultExpanded
        onChange={onPick}
      />
      {hasFailed ? (
        <Text accessibilityRole="alert" color={brandColors.error}>
          {t('privacy.saveFailed')}
        </Text>
      ) : null}
    </View>
  );
}
