import { useCallback, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack, usePreventRemove, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useHeaderActions } from '../../hooks/use-header-actions';
import { useIsOffline } from '../../hooks/use-is-offline';
import { useOfflineQueryState } from '../../hooks/use-offline-query-state';
import { useStackScreenOptions } from '../../hooks/use-stack-screen-options';
import { useViewerUserId } from '../../hooks/use-viewer-user-id';
import type { GymNotice } from '../../lib/gym-notices/gym-notice-requests';
import { useGymPageNotice } from '../../lib/gym-notices/use-gym-notice';
import { useAuth } from '../../providers/auth-provider';
import { useConfirm } from '../../providers/dialog-provider';
import { useTheme } from '../../providers/theme-provider';
import { useToast } from '../../providers/toast-provider';
import { ActivityIndicator } from '../ActivityIndicator';
import { EmptyState } from '../EmptyState';
import { OfflineState } from '../OfflineState';
import { GymNoticeComposerView } from './GymNoticeComposerView';
import { useGymNoticeActions } from './use-gym-notice-actions';
import { usePostGymNotice } from './use-post-gym-notice';

/** Staff write a notice to their gym's climbers. A page, because it has a keyboard, rules and the notice that is up. */
export function GymNoticeComposerScreen({ gymUuid }: { gymUuid: string }) {
  const { t } = useTranslation('boards');
  const { systemColors } = useTheme();
  const screenOptions = useStackScreenOptions();
  const { isAuthenticated, isLoading } = useAuth();
  const viewerId = useViewerUserId();
  return (
    <View style={[styles.page, { backgroundColor: systemColors.background }]}>
      <Stack.Screen options={{ ...screenOptions, title: t('mobile.gymNotice.post.title'), headerShown: true }} />
      {gymUuid === '' || (!isLoading && !isAuthenticated) ? (
        <CannotPost />
      ) : (
        // What somebody wrote never goes to another account, or to another gym.
        <ComposerForViewer key={`${gymUuid}:${viewerId}`} gymUuid={gymUuid} viewerId={viewerId} />
      )}
    </View>
  );
}

function CannotPost() {
  const { t } = useTranslation('boards');
  return (
    <EmptyState
      size="screen"
      icon="lock"
      title={t('mobile.gymNotice.post.closed.title')}
      body={t('mobile.gymNotice.post.closed.body')}
    />
  );
}

function ComposerForViewer({ gymUuid, viewerId }: { gymUuid: string; viewerId: string | null }) {
  const query = useGymPageNotice(gymUuid, { enabled: viewerId !== null, viewerId });
  const { data, isPending, refetch } = query;
  const offline = useOfflineQueryState(query);
  // Once it is open it stays open, with what they wrote. When they can't post any more, the server says why.
  const wasOpen = useRef(false);
  wasOpen.current ||= data?.canPost ?? false;
  if (data && wasOpen.current) {
    return <Composer gymUuid={gymUuid} gymName={data.gymName} notice={data.notice} />;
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
  return <CannotPost />;
}

function Composer({ gymUuid, gymName, notice }: { gymUuid: string; gymName: string; notice: GymNotice | null }) {
  const { t } = useTranslation('boards');
  const { t: common } = useTranslation('common');
  const router = useRouter();
  const confirm = useConfirm();
  const { showToast } = useToast();
  const isOffline = useIsOffline();
  const { onReport, onRemove, sheets } = useGymNoticeActions(gymName);
  const [isLeaving, setIsLeaving] = useState(false);

  // A link can open this page with nothing under it.
  const leave = useCallback(() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/home')), [router]);
  const onPosted = () => {
    showToast(t('mobile.gymNotice.post.posted'), 'success');
    setIsLeaving(true);
    letGo();
    leave();
  };
  // `failed` stays without a signal too: it may be up, and "post it when you have signal" would have them post it twice.
  const { written, write, length, trouble, isPosting, canPost, post } = usePostGymNotice(gymUuid, onPosted);

  // Cancel, the swipe back and Android's Back all come through here.
  const isAsking = useRef(false);
  const letGo = usePreventRemove(!isLeaving && (isPosting || length > 0), async ({ repeat }) => {
    if (isPosting || isAsking.current) {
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
    leading: { kind: 'cancel', onPress: leave, disabled: isPosting },
    trailing: {
      label: t('mobile.gymNotice.post.submit'),
      kind: 'send',
      prominent: true,
      onPress: () => void post(),
      disabled: !canPost || isOffline,
      loading: isPosting,
    },
    clearOnUnmount: true,
  });

  return (
    <>
      <GymNoticeComposerView
        written={written}
        onWrite={write}
        length={length}
        isPosting={isPosting}
        trouble={isOffline && !isPosting && trouble !== 'failed' ? 'offline' : trouble}
        notice={notice}
        onReport={onReport}
        onRemove={onRemove}
      />
      {sheets}
    </>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
