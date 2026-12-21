import { memo, useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { CompJudge, CompSetup } from '@boardsesh/graphql/operations/comps';
import { useSearchUsers } from '../../lib/graphql/hooks/use-social';
import { useStackScreenOptions } from '../../hooks/use-stack-screen-options';
import { hapticSelection } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { ActivityIndicator } from '../ActivityIndicator';
import { ArtRow } from '../ArtRow';
import { Avatar } from '../Avatar';
import { InlineSheetError } from '../InlineSheetError';
import { SearchField } from '../SearchField';
import { mapSearchResults, useDebouncedClimberSearch, type SocialPerson } from '../you/ClimberSearch';
import { CompFootnote, CompFormScroll, CompGroup, CompGroupLabel } from './CompFormParts';
import { useCompRowMenu } from './CompRowMenu';
import { CompSetupScreenState } from './CompSetupScreenState';
import { confirmCompAction } from './comp-confirm';
import { useCompSetupScreen } from './use-comp-setup-screen';

/** The server's cap on judges per comp. */
const MAX_JUDGES = 20;
/** Search shows its first few matches; a longer name narrows it. */
const RESULTS_SHOWN = 10;
const AVATAR_SIZE = 36;

/**
 * Who judges the comp: they record each go on their phone, check climbers in
 * and mark no-shows. A host invites them by searching climbers and removes
 * them here.
 */
export default function CompJudgesScreen() {
  const screen = useCompSetupScreen();
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const screenOptions = useStackScreenOptions();
  const header = <Stack.Screen options={{ ...screenOptions, title: t('judges.title'), headerShown: true }} />;
  if (!screen.setup) {
    return (
      <>
        {header}
        <CompSetupScreenState
          loading={screen.enabled && screen.query.isLoading}
          failed={screen.query.isError}
          onRetry={() => void screen.query.refetch()}
        />
      </>
    );
  }
  return (
    <View style={[styles.flex, { backgroundColor: systemColors.background }]}>
      {header}
      <Judges screen={screen} setup={screen.setup} />
    </View>
  );
}

function Judges({ screen, setup }: { screen: ReturnType<typeof useCompSetupScreen>; setup: CompSetup }) {
  const { t } = useTranslation('comps');
  const { isHost, actions, clearError, reportError, errorMessage } = screen;
  const [searchQuery, setSearchQuery] = useState('');
  const { debouncedSearchQuery, canUseSearchQuery, searchIsDebouncing } = useDebouncedClimberSearch(searchQuery);
  const canInvite = isHost && setup.status !== 'cancelled' && setup.judges.length < MAX_JUDGES;
  const search = useSearchUsers(debouncedSearchQuery, canInvite && canUseSearchQuery);
  const judgeIds = useMemo(() => new Set(setup.judges.map((judge) => judge.userId)), [setup.judges]);
  const results = useMemo(
    () =>
      mapSearchResults(search.data?.pages[0]?.results ?? [])
        .filter((person) => !judgeIds.has(person.id))
        .slice(0, RESULTS_SHOWN),
    [search.data, judgeIds],
  );

  const invite = useCallback(
    async (person: SocialPerson) => {
      hapticSelection();
      clearError();
      try {
        await actions.run('addCompJudge', { compUuid: setup.uuid, userId: person.id });
        setSearchQuery('');
      } catch (error) {
        reportError(error);
      }
    },
    [clearError, actions, setup.uuid, reportError],
  );

  const remove = useCallback(
    async (judge: CompJudge) => {
      const name = judge.displayName ?? t('judges.unknown');
      const confirmed = await confirmCompAction({
        title: t('judges.removeTitle', { name }),
        body: t('judges.removeBody'),
        confirm: t('judges.remove'),
        cancel: t('overview.keep'),
        destructive: true,
      });
      if (!confirmed) {
        return;
      }
      clearError();
      try {
        await actions.run('removeCompJudge', { compUuid: setup.uuid, userId: judge.userId });
      } catch (error) {
        reportError(error);
      }
    },
    [t, clearError, actions, setup.uuid, reportError],
  );

  const searching = canUseSearchQuery && search.isLoading;
  return (
    <CompFormScroll testID="comp-judges">
      <InlineSheetError message={errorMessage} visible={errorMessage !== null} scope="comp-judges" />
      {setup.judges.length > 0 ? (
        <CompGroup footnote={t('judges.hint')}>
          {setup.judges.map((judge) => (
            <JudgeRow key={judge.userId} judge={judge} canRemove={isHost} onRemove={remove} />
          ))}
        </CompGroup>
      ) : (
        <CompFootnote>{t('judges.empty')}</CompFootnote>
      )}
      {canInvite ? (
        <>
          <CompGroupLabel>{t('judges.invite')}</CompGroupLabel>
          <SearchField
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={t('judges.searchPlaceholder')}
            clearAccessibilityLabel={t('judges.clearSearch')}
          />
          {searching || searchIsDebouncing ? <ActivityIndicator accessibilityLabel={t('states.loading')} /> : null}
          {results.length > 0 ? (
            <CompGroup>
              {results.map((person) => (
                <PersonRow key={person.id} person={person} onInvite={invite} />
              ))}
            </CompGroup>
          ) : null}
          {canUseSearchQuery && !search.isLoading && results.length === 0 ? (
            <CompFootnote>{search.isError ? t('judges.searchError') : t('judges.noMatches')}</CompFootnote>
          ) : null}
        </>
      ) : null}
      {isHost && setup.judges.length >= MAX_JUDGES ? (
        <CompFootnote>{t('judges.full', { max: MAX_JUDGES })}</CompFootnote>
      ) : null}
    </CompFormScroll>
  );
}

const JudgeRow = memo(function JudgeRow({
  judge,
  canRemove,
  onRemove,
}: {
  judge: CompJudge;
  canRemove: boolean;
  onRemove: (judge: CompJudge) => void;
}) {
  const { t } = useTranslation('comps');
  const name = judge.displayName ?? t('judges.unknown');
  const art = useMemo(
    () => <Avatar uri={judge.avatarUrl} name={judge.displayName} size={AVATAR_SIZE} />,
    [judge.avatarUrl, judge.displayName],
  );
  const items = useMemo(
    () => (canRemove ? [{ key: 'remove' as const, label: t('judges.remove'), destructive: true }] : []),
    [canRemove, t],
  );
  const select = useCallback(() => onRemove(judge), [onRemove, judge]);
  const menu = useCompRowMenu(items, select, t('judges.actions', { name }));
  return (
    <ArtRow
      art={art}
      artSize="compact"
      title={name}
      titleVariant="body"
      accessory={menu.accessory}
      accessibilityActions={menu.accessibilityActions}
      onAccessibilityAction={menu.onAccessibilityAction}
      testID={`comp-judge-${judge.userId}`}
    />
  );
});

const PersonRow = memo(function PersonRow({
  person,
  onInvite,
}: {
  person: SocialPerson;
  onInvite: (person: SocialPerson) => void;
}) {
  const { t } = useTranslation('comps');
  const name = person.displayName || t('judges.unknown');
  const art = useMemo(
    () => <Avatar uri={person.avatarUrl} name={person.displayName} size={AVATAR_SIZE} />,
    [person.avatarUrl, person.displayName],
  );
  const handlePress = useCallback(() => onInvite(person), [onInvite, person]);
  return (
    <ArtRow
      art={art}
      artSize="compact"
      title={name}
      titleVariant="body"
      subtitle={t('judges.tapToInvite')}
      onPress={handlePress}
      accessibilityLabel={t('judges.inviteLabel', { name })}
      testID={`comp-judge-candidate-${person.id}`}
    />
  );
});

const styles = StyleSheet.create({
  flex: { flex: 1 },
});
