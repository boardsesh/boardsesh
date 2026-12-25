import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  CLAIM_REFERRAL_USERNAME,
  referralUrl,
  SET_REFERRAL_ALERTS,
  type ReferralDashboard,
} from '@boardsesh/shared-schema/referrals';
import { getHttpClient } from '../../lib/graphql/client';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { dashboardKey } from '../../lib/referrals/hooks';
import { registerNotificationDevice } from '../../notifications/device-registration';
import { useFeatureFlag } from '../../providers/feature-flag-context';
import { useToast } from '../../providers/toast-provider';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { AuthTextInput } from '../AuthTextInput';
import { Button } from '../Button';
import { ShareAppSheet } from '../ShareAppSheet';
import { SwitchRow } from '../SwitchRow';
import { Text } from '../Text';
import { ReferralCard } from './ReferralProgress';

interface Props {
  dashboard: ReferralDashboard;
  userId: string;
}

export function ReferralLink({ dashboard, userId, edit }: { edit: boolean } & Props) {
  const { t } = useTranslation('referralMobile');
  const { systemColors } = useTheme();
  const client = useQueryClient();
  const { showToast } = useToast();
  const shortLinks = useFeatureFlag('short-share-links') === true;
  const [sharing, setSharing] = useState(false);
  const [editing, setEditing] = useState(edit);
  const [draft, setDraft] = useState(dashboard.username ?? '');
  const input = draft.trim().replace(/^@/, '');
  const valid = /^[A-Za-z0-9]{7,32}$/.test(input);
  const name = input.toLowerCase();

  const save = useMutation({
    mutationFn: async () => {
      const response = await getHttpClient().request<{ claimReferralUsername: string }>(CLAIM_REFERRAL_USERNAME, {
        name,
      });
      return response.claimReferralUsername;
    },
    onSuccess: (username) => {
      client.setQueryData<ReferralDashboard>(
        dashboardKey(userId),
        (previous) => previous && { ...previous, username, name: previous.name.length < 7 ? previous.name : username },
      );
      void client.invalidateQueries({ queryKey: dashboardKey(userId) });
      setDraft(username);
      setEditing(false);
      showToast(t('saved'), 'success');
    },
  });
  return (
    <ReferralCard title={t('invite')}>
      <Text variant="headline" selectable color={systemColors.accent}>
        {referralUrl(dashboard.name, shortLinks)}
      </Text>
      <Button title={t('share')} icon="share" onPress={() => setSharing(true)} />
      {sharing ? <ShareAppSheet referralName={dashboard.name} onDismiss={() => setSharing(false)} /> : null}
      {editing ? (
        <>
          <AuthTextInput
            label={t('username')}
            value={draft}
            onChangeText={(text) => {
              setDraft(text);
              save.reset();
            }}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            editable={!save.isPending}
            error={save.isError ? t('taken') : undefined}
          />
          <Text variant="footnote" tone="secondary">
            {t('nameHint')}
          </Text>
          {valid ? (
            <Text color={systemColors.accent} variant="subheadline">
              {referralUrl(name, shortLinks)}
            </Text>
          ) : null}
          <View style={styles.actions}>
            <Button variant="text" disabled={save.isPending} title={t('cancel')} onPress={() => setEditing(false)} />
            <Button
              disabled={!valid || name === dashboard.username || save.isPending}
              loading={save.isPending}
              title={t('save')}
              onPress={() => save.mutate()}
            />
          </View>
        </>
      ) : (
        <Button
          variant="outlined"
          title={dashboard.username ? t('change') : t('choose')}
          onPress={() => setEditing(true)}
        />
      )}
    </ReferralCard>
  );
}

type Setting = 'reminders' | 'celebrations';

export function ReferralAlerts({ dashboard, userId }: Props) {
  const { t } = useTranslation('referralMobile');
  const client = useQueryClient();
  const { showToast } = useToast();
  const update = useMutation({
    mutationFn: async ({ setting, enabled }: { setting: Setting; enabled: boolean }) => {
      const generation = captureAuthCredentialGeneration();
      // Disabling must always work, even after system permission was revoked.
      if (enabled && !(await registerNotificationDevice(true))) {
        throw new Error('permission');
      }
      if (!isAuthCredentialGenerationCurrent(generation)) {
        throw new Error('signed out');
      }
      const changes = { reminders: dashboard.reminders, celebrations: dashboard.celebrations, [setting]: enabled };
      const response = await getHttpClient().request<{ setReferralAlerts: boolean }>(SET_REFERRAL_ALERTS, changes);
      if (!response.setReferralAlerts) {
        throw new Error('saving failed');
      }
      return changes;
    },
    onSuccess: (changes) => {
      client.setQueryData<ReferralDashboard>(
        dashboardKey(userId),
        (previous) => previous && { ...previous, ...changes },
      );
    },
    onError: (error) => showToast(error.message === 'permission' ? t('permission') : t('failed'), 'error'),
  });

  return (
    <ReferralCard title={t('alerts')}>
      <Text variant="footnote" tone="secondary">
        {t('alertHint')}
      </Text>
      {(['reminders', 'celebrations'] as const).map((setting) => (
        <SwitchRow
          key={setting}
          label={t(`alert.${setting}`)}
          value={dashboard[setting]}
          disabled={update.isPending}
          onValueChange={(enabled) => update.mutate({ setting, enabled })}
        />
      ))}
    </ReferralCard>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[3], justifyContent: 'flex-end' },
});
