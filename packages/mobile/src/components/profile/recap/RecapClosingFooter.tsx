import { RECAP_MIN_SENDS } from '@boardsesh/profile-stats';
import { memo, useEffect } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { announceQueued } from '../../../lib/announce-queued';
import type { RecapShareError } from '../../../lib/profile-summary/use-recap-share';
import { spacing } from '../../../theme/tokens';
import { Button } from '../../Button';
import { Text } from '../../Text';
import { recapColors } from './recap-palette';
import type { RecapFormat } from './recap-page-text';

function errorText(error: RecapShareError, t: RecapFormat['t']): string {
  switch (error) {
    case 'offline':
      return t('mobile.profileSummary.recap.errorOffline');
    case 'rateLimited':
      return t('mobile.profileSummary.recap.errorRateLimited');
    case 'unavailable':
      return t('mobile.profileSummary.recap.errorUnavailable');
    case 'failed':
      return t('mobile.profileSummary.recap.errorFailed');
  }
}

export type RecapShareControls = {
  available: boolean;
  sharing: boolean;
  error: RecapShareError | null;
  onShare: () => void;
};

export type RecapClosingFooterProps = {
  /** Null for a "so far" recap: there is no card for it, so the footer says how a month earns one. */
  share: RecapShareControls | null;
  isPrivate: boolean;
  format: RecapFormat;
};

/**
 * Under the closing page, outside the tap area so a press on Share never turns the page: the
 * Share button, the private-profile note and any error. Errors show here, not in a toast, because
 * a toast draws behind this full-screen route.
 */
export const RecapClosingFooter = memo(function RecapClosingFooter({
  share,
  isPrivate,
  format,
}: RecapClosingFooterProps) {
  const { t } = format;
  const error = share?.error ? errorText(share.error, t) : null;
  useEffect(() => {
    // Android reads the live region; iOS needs the announcement.
    if (error && Platform.OS === 'ios') {
      announceQueued(error);
    }
  }, [error]);

  if (!share) {
    return (
      <View style={styles.footer}>
        <Text variant="footnote" color={recapColors.secondaryLabel}>
          {t('mobile.profileSummary.recap.soFarNote', { min: RECAP_MIN_SENDS })}
        </Text>
      </View>
    );
  }
  return (
    <View style={styles.footer}>
      {share.available ? (
        <Button
          title={t('mobile.profileSummary.recap.share')}
          accessibilityLabel={t('mobile.profileSummary.recap.shareA11y')}
          icon="share"
          variant="filled"
          size="large"
          tintColor={recapColors.fill}
          loading={share.sharing}
          disabled={share.sharing}
          onPress={share.onShare}
          style={styles.shareButton}
        />
      ) : null}
      {share.available && isPrivate ? (
        <Text variant="footnote" color={recapColors.secondaryLabel} style={styles.centred}>
          {t('mobile.profileSummary.recap.privateNote')}
        </Text>
      ) : null}
      {error ? (
        <Text variant="footnote" color={recapColors.error} accessibilityLiveRegion="polite" style={styles.centred}>
          {error}
        </Text>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  footer: { paddingHorizontal: spacing[5], paddingTop: spacing[3], gap: spacing[2] },
  centred: { textAlign: 'center' },
  shareButton: { width: '100%' },
});
