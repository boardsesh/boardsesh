import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { PrivacyAudience, PrivacyContentType } from '@boardsesh/graphql/operations/privacy';
import { AudiencePicker, SOCIAL_AUDIENCES } from './AudiencePicker';
import { Text } from '../Text';
import { useContentAudience } from '../../lib/graphql/hooks/use-resource-privacy';
import { usePrivacySettings, useSetContentAudience } from '../../lib/graphql/hooks/use-privacy';
import { useConnectivity } from '../../lib/connectivity/use-connectivity';
import { useTheme } from '../../providers/theme-provider';

/** Reads the actual audience; never guesses that an existing post is public. */
export function ContentAudienceControl({
  entityType,
  entityId,
  onAudienceSaved,
  disabled = false,
  defaultExpanded,
  confirmPublishing = false,
}: {
  entityType: PrivacyContentType;
  entityId: string;
  /** After the server accepts a change: the new audience and the one it replaced. */
  onAudienceSaved?: (audience: PrivacyAudience, previous: PrivacyAudience) => void;
  disabled?: boolean;
  /** For a host that shows it on demand, so the options are there at once. */
  defaultExpanded?: boolean;
  /** Require a separate confirmation when opening an existing log from the video composer. */
  confirmPublishing?: boolean;
}) {
  const { t } = useTranslation('settings');
  const { brandColors } = useTheme();
  const { data: settings } = usePrivacySettings();
  const { data: saved } = useContentAudience(entityType, entityId);
  const update = useSetContentAudience();
  const { effectiveOffline } = useConnectivity();
  if (!settings?.enabled || !saved) {
    return null;
  }
  if (!saved.canEdit) {
    return null;
  }
  return (
    <View>
      <AudiencePicker
        audience={saved.audience}
        options={SOCIAL_AUDIENCES}
        confirmPublic={settings.isPrivate || confirmPublishing}
        disabled={disabled || effectiveOffline || update.isPending}
        defaultExpanded={defaultExpanded}
        onChange={(audience) => {
          const previous = saved.audience;
          update.mutate(
            { entityType, entityId, audience, privacyRevision: settings.privacyRevision },
            { onSuccess: () => onAudienceSaved?.(audience, previous) },
          );
        }}
      />
      {update.isError ? (
        <Text accessibilityRole="alert" color={brandColors.error}>
          {t('privacy.saveFailed')}
        </Text>
      ) : null}
    </View>
  );
}
