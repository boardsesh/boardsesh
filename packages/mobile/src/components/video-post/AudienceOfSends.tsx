import { useState } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { PrivacyAudience } from '@boardsesh/graphql/operations/privacy';
import { useConnectivity } from '../../lib/connectivity/use-connectivity';
import { usePrivacySettings, useSetContentAudience } from '../../lib/graphql/hooks/use-privacy';
import { useTheme } from '../../providers/theme-provider';
import { AudiencePicker, SOCIAL_AUDIENCES } from '../privacy/AudiencePicker';
import { Text } from '../Text';
import type { LogAudience } from './audience';
import type { LogToPost } from './use-log-to-post';

type OneLog = { audience: LogAudience; picker: LogToPost['picker'] };

/** Saves who can see each of these logs, one after the other. One that the server refuses stays what it was. */
export function useSaveAudiences() {
  const { data: settings } = usePrivacySettings();
  const { mutateAsync } = useSetContentAudience();
  const [isSaving, setSaving] = useState(false);
  const [hasFailed, setFailed] = useState(false);
  const save = async (changes: readonly (readonly [OneLog, LogAudience])[]) => {
    setSaving(true);
    let isRefused = false;
    for (const [{ picker, audience: now }, audience] of changes) {
      if (!picker || audience === 'unknown' || (now === audience && picker.kind === 'log')) {
        continue;
      }
      if (picker.kind === 'new') {
        picker.privacy.chooseAudience(audience);
      } else if (settings) {
        const { privacyRevision } = settings;
        try {
          await mutateAsync({ entityType: 'tick', entityId: picker.uuid, audience, privacyRevision });
        } catch {
          isRefused = true;
        }
      }
    }
    setFailed(isRefused);
    setSaving(false);
  };
  return { save, isSaving, hasFailed };
}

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
  const isStale = logs.some(({ picker }) => picker?.kind === 'new' && picker.privacy.revisionChanged);
  return (
    <View>
      {isStale ? <Text accessibilityRole="alert">{t('privacy.revisionChanged')}</Text> : null}
      <AudiencePicker
        audience={audience}
        options={SOCIAL_AUDIENCES}
        confirmPublic={settings?.isPrivate}
        reconfirmPublic={isStale}
        disabled={isSaving || (effectiveOffline && logs.some(({ picker }) => picker?.kind === 'log'))}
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
