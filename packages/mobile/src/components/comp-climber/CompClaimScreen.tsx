import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { useStackScreenOptions } from '../../hooks/use-stack-screen-options';
import { readCompClaimToken } from '../../lib/comps/comp-claim-link';
import { claimFailure, type CompEntryFailure } from '../../lib/comps/comp-entry-errors';
import { myCompEntriesQueryKey, publicCompQueryKey } from '../../lib/comps/comp-query-keys';
import { fetchMyCompEntries, fetchPublicComp, useClaimCompEntry } from '../../lib/comps/use-my-comp-entries';
import { useGymCompsEnabled } from '../../lib/comps/use-gym-comps-enabled';
import { hapticSuccess } from '../../lib/haptics';
import { openSignIn } from '../../lib/routing/open-sign-in';
import { useAuth } from '../../providers/auth-provider';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { Button } from '../Button';
import { EmptyState } from '../EmptyState';
import { Text } from '../Text';
import { compWatchHref } from './comp-watch-route';

type ClaimState =
  | { kind: 'working' }
  | { kind: 'done'; compUuid: string; categoryName: string }
  | { kind: 'failed'; failure: CompEntryFailure | 'missing' };

function firstParam(value: string | string[] | undefined): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return first && first.length > 0 ? first : null;
}

/** Failures a second try can fix. */
const RETRYABLE = new Set<ClaimState['kind'] | CompEntryFailure | 'missing'>(['unknown', 'unavailable']);

/**
 * The claim link a judge shows as a QR code (`comp-claim-link.ts`): links the
 * entry a host typed in to the signed-in climber, so the judges' record of
 * their goes lands in their logbook. Says plainly when the code ran out, when
 * the entry already has an account, and when the climber already has an entry
 * in that category.
 */
export default function CompClaimScreen() {
  const params = useLocalSearchParams<{ token?: string; comp?: string }>();
  const token = firstParam(params.token);
  const compParam = firstParam(params.comp);
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const router = useRouter();
  const screenOptions = useStackScreenOptions();
  const queryClient = useQueryClient();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  // With the `gym-comps` flag off a scanned link says comps are unavailable and calls nothing.
  const enabled = useGymCompsEnabled();
  const claim = useClaimCompEntry();
  const [state, setState] = useState<ClaimState>(token ? { kind: 'working' } : { kind: 'failed', failure: 'missing' });
  const started = useRef(false);

  const run = useCallback(async () => {
    if (!token || !enabled) {
      return;
    }
    setState({ kind: 'working' });
    try {
      const entry = await claim.mutateAsync(token);
      const comp = await queryClient
        .fetchQuery({ queryKey: publicCompQueryKey(entry.compUuid), queryFn: () => fetchPublicComp(entry.compUuid) })
        .catch(() => null);
      const categoryName = comp?.categories.find((category) => category.uuid === entry.categoryUuid)?.name ?? '';
      hapticSuccess();
      setState({ kind: 'done', compUuid: entry.compUuid, categoryName });
    } catch (error) {
      // Only a CONFLICT needs the comp and the climber's entries to tell its two cases apart.
      const [comp, myEntries] = compParam
        ? await Promise.all([
            queryClient
              .fetchQuery({ queryKey: publicCompQueryKey(compParam), queryFn: () => fetchPublicComp(compParam) })
              .catch(() => null),
            queryClient
              .fetchQuery({ queryKey: myCompEntriesQueryKey(compParam), queryFn: () => fetchMyCompEntries(compParam) })
              .catch(() => null),
          ])
        : [null, null];
      const entrantUuid = readCompClaimToken(token)?.entrantUuid ?? null;
      setState({ kind: 'failed', failure: claimFailure(error, { entrantUuid, comp, myEntries }) });
    }
  }, [token, enabled, compParam, claim, queryClient]);

  useEffect(() => {
    if (started.current || !token || !enabled || authLoading || !isAuthenticated) {
      return;
    }
    started.current = true;
    void run();
  }, [token, enabled, authLoading, isAuthenticated, run]);

  const close = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
  }, [router]);
  const openComp = useCallback((compUuid: string) => router.replace(compWatchHref(compUuid, 'root')), [router]);

  let body;
  if (!enabled) {
    body = (
      <>
        <EmptyState size="screen" icon="error" title={t('climber.claim.title')} />
        <Text variant="body" color={systemColors.secondaryLabel} style={styles.message} testID="comp-claim-error">
          {t('climber.errors.unavailable')}
        </Text>
      </>
    );
  } else if (token && !authLoading && !isAuthenticated) {
    body = (
      <>
        <EmptyState
          size="screen"
          icon="person"
          title={t('climber.claim.signIn')}
          body={t('climber.claim.signInBody')}
        />
        <Button
          title={t('climber.claim.signInAction')}
          onPress={() => openSignIn(router, 'root')}
          style={styles.button}
        />
      </>
    );
  } else if (state.kind === 'working') {
    body = <ActivityIndicator size="large" accessibilityLabel={t('climber.claim.working')} />;
  } else if (state.kind === 'done') {
    body = (
      <>
        <EmptyState
          size="screen"
          icon="tick.outline"
          title={t('climber.claim.done', { category: state.categoryName })}
          body={t('climber.claim.doneBody')}
        />
        <Button
          title={t('climber.claim.open')}
          onPress={() => openComp(state.compUuid)}
          style={styles.button}
          testID="comp-claim-open"
        />
      </>
    );
  } else {
    const message = state.failure === 'missing' ? t('climber.claim.missing') : t(`climber.errors.${state.failure}`);
    body = (
      <>
        <EmptyState size="screen" icon="error" title={t('climber.claim.title')} />
        <Text variant="body" color={systemColors.secondaryLabel} style={styles.message} testID="comp-claim-error">
          {message}
        </Text>
        {RETRYABLE.has(state.failure) ? (
          <Button
            title={t('climber.claim.retry')}
            variant="outlined"
            onPress={() => void run()}
            style={styles.button}
          />
        ) : null}
      </>
    );
  }

  return (
    <>
      <Stack.Screen options={{ ...screenOptions, title: t('climber.claim.title'), headerShown: true }} />
      <View style={[styles.centered, { backgroundColor: systemColors.background }]} testID="comp-claim">
        {body}
        <Button title={t('climber.claim.close')} variant="text" onPress={close} style={styles.button} />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing[8] },
  message: { textAlign: 'center' },
  button: { marginTop: spacing[4] },
});
