import { useCallback, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack, usePreventRemove, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useHeaderActions } from '../../hooks/use-header-actions';
import { useIsOffline } from '../../hooks/use-is-offline';
import { useOfflineQueryState } from '../../hooks/use-offline-query-state';
import { useStackScreenOptions } from '../../hooks/use-stack-screen-options';
import { useViewerUserId } from '../../hooks/use-viewer-user-id';
import type { GymGuestWifi } from '../../lib/guest-wifi/guest-wifi-requests';
import { useGuestWifiToEdit } from '../../lib/guest-wifi/use-gym-guest-wifi';
import { useAuth } from '../../providers/auth-provider';
import { useConfirm } from '../../providers/dialog-provider';
import { useTheme } from '../../providers/theme-provider';
import { useToast } from '../../providers/toast-provider';
import { ActivityIndicator } from '../ActivityIndicator';
import { EmptyState } from '../EmptyState';
import { OfflineState } from '../OfflineState';
import { GuestWifiFormView } from './GuestWifiFormView';
import { useSaveGuestWifi } from './use-save-guest-wifi';

/** Staff share their gym's guest Wi-Fi. A page, because it has a keyboard, choices and a preview. */
export function GuestWifiFormScreen({ gymUuid }: { gymUuid: string }) {
  const { t } = useTranslation('boards');
  const { systemColors } = useTheme();
  const screenOptions = useStackScreenOptions();
  const { isAuthenticated, isLoading } = useAuth();
  const viewerId = useViewerUserId();
  return (
    <View style={[styles.page, { backgroundColor: systemColors.background }]}>
      <Stack.Screen options={{ ...screenOptions, title: t('mobile.gymWifi.form.title'), headerShown: true }} />
      {gymUuid === '' || (!isLoading && !isAuthenticated) ? (
        <CannotShare />
      ) : (
        // A password somebody typed never goes to another account, or to another gym.
        <FormForViewer key={`${gymUuid}:${viewerId}`} gymUuid={gymUuid} viewerId={viewerId} />
      )}
    </View>
  );
}

function CannotShare() {
  const { t } = useTranslation('boards');
  return (
    <EmptyState
      size="screen"
      icon="lock"
      title={t('mobile.gymWifi.form.closed.title')}
      body={t('mobile.gymWifi.form.closed.body')}
    />
  );
}

function FormForViewer({ gymUuid, viewerId }: { gymUuid: string; viewerId: string | null }) {
  const query = useGuestWifiToEdit(gymUuid, viewerId);
  const { data, isPending, isFetching, refetch } = query;
  const offline = useOfflineQueryState(query);
  // Once it is open it stays open, with what they wrote. When they can't save any more, the server says why.
  const wasOpen = useRef(false);
  wasOpen.current ||= data?.canShare ?? false;
  if (data && wasOpen.current) {
    return <Form gymUuid={gymUuid} network={data.network} isChecking={isFetching} />;
  }
  if (offline.isBlocked && offline.reason) {
    return <OfflineState reason={offline.reason} onRetry={() => void refetch()} />;
  }
  if (isPending) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator size="large" />
      </View>
    );
  }
  return <CannotShare />;
}

type FormProps = { gymUuid: string; network: GymGuestWifi | null; isChecking: boolean };

function Form({ gymUuid, network, isChecking }: FormProps) {
  const { t } = useTranslation('boards');
  const { t: common } = useTranslation('common');
  const router = useRouter();
  const confirm = useConfirm();
  const { showToast } = useToast();
  const isOffline = useIsOffline();
  const [isLeaving, setIsLeaving] = useState(false);

  // A link can open this page with nothing under it.
  const leave = useCallback(() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/home')), [router]);
  const onSaved = () => {
    showToast(t('mobile.gymWifi.form.saved'), 'success');
    setIsLeaving(true);
    letGo();
    leave();
  };
  const edit = useSaveGuestWifi({ gymUuid, network, isChecking, onSaved });
  const { task, trouble, isChanged, canSave, isWaiting, save } = edit;
  const isSaving = task === 'save';

  // Cancel, the swipe back and Android's Back all come through here.
  const isAsking = useRef(false);
  const letGo = usePreventRemove(!isLeaving && (isSaving || isChanged), async ({ repeat }) => {
    if (isSaving || isAsking.current) {
      return;
    }
    isAsking.current = true;
    const isSure = await confirm({
      title: common('unsavedChanges.title'),
      message: common('unsavedChanges.message'),
      confirmLabel: common('unsavedChanges.discard'),
      cancelLabel: common('unsavedChanges.keepEditing'),
      destructive: true,
    });
    isAsking.current = false;
    if (isSure) {
      setIsLeaving(true);
      repeat();
    }
  });

  useHeaderActions({
    leading: { kind: 'cancel', onPress: leave, disabled: isSaving },
    trailing: {
      label: t('mobile.gymWifi.form.save'),
      kind: 'confirm',
      prominent: true,
      onPress: () => void save(),
      disabled: !canSave || isOffline,
      loading: isSaving || (isWaiting && !isOffline),
    },
    clearOnUnmount: true,
  });

  return (
    <GuestWifiFormView
      form={edit.form}
      onChange={edit.change}
      problem={edit.problem}
      // `failed` stays without a signal too: it may be saved already.
      trouble={isOffline && !isSaving && trouble !== 'failed' ? 'offline' : trouble}
      task={task}
      hasUnseenPassword={edit.hasUnseenPassword}
      erasesPassword={edit.erasesPassword}
      onShowSaved={() => void edit.showSaved()}
    />
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
