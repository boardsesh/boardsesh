import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { parseSharePath, parseShortLink, sharePrefix, SHORT_LINK_HOST } from '@boardsesh/play-view/short-links';
import { ActivityIndicator } from '../../../src/components/ActivityIndicator';
import { Button } from '../../../src/components/Button';
import { OfflineState } from '../../../src/components/OfflineState';
import { Text } from '../../../src/components/Text';
import { gymPageHref, isGymUuid } from '../../../src/components/gym-page/gym-page-route';
import { offlineReasonFor } from '../../../src/hooks/use-offline-query-state';
import { useConnectivity } from '../../../src/lib/connectivity/use-connectivity';
import { BACKEND_URL } from '../../../src/lib/env';
import { isSameOriginPath } from '../../../src/lib/routing/same-origin-path';
import { spacing } from '../../../src/theme/tokens';

type LookupState = 'loading' | 'unavailable' | 'error';
const LOOKUP_TIMEOUT_MS = 10_000;

/** Only public destinations of the requested kind may reach Expo Router. */
function destination(body: unknown, prefix: string): Href | null {
  if (!body || typeof body !== 'object' || !('path' in body) || typeof body.path !== 'string') {
    return null;
  }
  const target = parseSharePath(body.path);
  if (!target || sharePrefix(target) !== prefix || !isSameOriginPath(body.path)) {
    return null;
  }
  if (target.kind === 'gym') {
    // A slug such as "mine" would open a different screen in /gyms.
    return 'gymUuid' in body && typeof body.gymUuid === 'string' && isGymUuid(body.gymUuid)
      ? gymPageHref(body.gymUuid)
      : null;
  }
  return body.path as Href;
}

async function lookUpShare(path: string, prefix: string, signal: AbortSignal): Promise<Href | null> {
  const response = await fetch(`${BACKEND_URL}/share-links${path}`, {
    credentials: 'omit',
    redirect: 'error',
    signal,
  });
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error('Share lookup failed');
  }
  return destination(await response.json(), prefix);
}

/** A fresh lookup on each open respects visibility changes after sharing. */
export default function ShortLinkRoute() {
  const { prefix, code } = useLocalSearchParams<{ prefix: string; code: string }>();
  const path = parseShortLink(`https://${SHORT_LINK_HOST}/${prefix}/${code}`);
  const router = useRouter();
  const { t } = useTranslation('common');
  const { effectiveOffline, reason } = useConnectivity();
  const [state, setState] = useState<LookupState>('loading');
  const [attempt, setAttempt] = useState(0);

  useFocusEffect(
    useCallback(() => {
      if (!path || effectiveOffline) {
        return;
      }
      setState('loading');
      const controller = new AbortController();
      const timeout = setTimeout(() => {
        controller.abort();
        setState('error');
      }, LOOKUP_TIMEOUT_MS);

      void lookUpShare(path, prefix, controller.signal)
        .then((href) => {
          if (controller.signal.aborted) {
            return;
          }
          if (href) {
            router.replace(href);
          } else {
            setState('unavailable');
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setState('error');
          }
        })
        .finally(() => clearTimeout(timeout));

      // A slower first lookup must never navigate over a second tap.
      return () => {
        clearTimeout(timeout);
        controller.abort();
      };
    }, [attempt, effectiveOffline, path, prefix, router]),
  );

  const renderStatus = () => {
    if (!path || state === 'unavailable') {
      return (
        <Text variant="headline" style={styles.message}>
          {t('mobile.shortLink.unavailable')}
        </Text>
      );
    }
    if (effectiveOffline) {
      return <OfflineState reason={offlineReasonFor(reason)} />;
    }
    if (state === 'error') {
      return <OfflineState reason="error" onRetry={() => setAttempt((count) => count + 1)} />;
    }
    return <ActivityIndicator accessibilityLabel={t('actions.loading')} />;
  };
  const showActions = !path || effectiveOffline || state !== 'loading';
  return (
    <View style={styles.body}>
      <Stack.Screen options={{ title: t('mobile.shortLink.title'), headerShown: showActions, animation: 'none' }} />
      {renderStatus()}
      {showActions ? <Button title={t('mobile.nav.home')} onPress={() => router.replace('/(tabs)/home')} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing[4], padding: spacing[4] },
  message: { textAlign: 'center' },
});
