import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { parseReferralName } from '@boardsesh/shared-schema/referrals';
import { useClaim, useCreatorSearch } from '../../lib/referrals/hooks';
import { useToast } from '../../providers/toast-provider';
import { spacing } from '../../theme/tokens';
import { AuthTextInput } from '../AuthTextInput';
import { Button } from '../Button';
import { Text } from '../Text';

interface ClaimProps {
  userId: string;
  suggestion: string | null;
  onDone?: () => void;
}

export function ReferralClaim({ userId, suggestion, onDone }: ClaimProps) {
  const { t } = useTranslation('referralMobile');
  const { showToast } = useToast();
  // Null means untouched. Empty text is an explicit removal and cannot be
  // overwritten by an installation result that arrives while typing.
  const [manual, setManual] = useState<string | null>(null);
  const [selection, setSelection] = useState<string | null>(null);
  const draft = manual ?? suggestion ?? '';
  // @handle always requires selecting an approved creator. Their link can differ from their Instagram.
  const name = selection ?? parseReferralName(draft);
  const creators = useCreatorSearch(userId, selection || manual === null ? '' : draft);
  const claim = useClaim(userId);
  const submitting = useRef(false);

  function save(chosen: string | null) {
    if (submitting.current) {
      return;
    }
    submitting.current = true;
    claim.mutate(chosen, {
      onSuccess: () => {
        if (chosen) {
          showToast(t('thanks'), 'success');
        }
        onDone?.();
      },
      onSettled: () => {
        submitting.current = false;
      },
    });
  }

  return (
    <View style={styles.form}>
      <Text variant="subheadline" tone="secondary">
        {t('privacy')}
      </Text>
      <AuthTextInput
        label={t('who')}
        placeholder={t('search')}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect={false}
        value={draft}
        editable={!claim.isPending}
        onChangeText={(text) => {
          setManual(text);
          setSelection(null);
          claim.reset();
        }}
        error={claim.isError ? t('unavailable') : undefined}
      />
      {creators.map((creator) => (
        <Button
          key={creator.name}
          title={t('creator', { handle: creator.instagram })}
          variant="tonal"
          disabled={claim.isPending}
          onPress={() => {
            setSelection(creator.name);
            setManual('@' + creator.instagram);
            claim.reset();
          }}
        />
      ))}
      <Text variant="footnote" tone="secondary">
        {t('claimHint')}
      </Text>
      <Button
        title={name ? t('credit', { name }) : t('confirm')}
        disabled={!name || claim.isPending}
        loading={claim.isPending}
        onPress={() => save(name)}
      />
      {onDone || suggestion ? (
        <Button variant="text" title={t('skip')} disabled={claim.isPending} onPress={() => save(null)} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({ form: { gap: spacing[3] } });
