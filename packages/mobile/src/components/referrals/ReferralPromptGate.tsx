import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSegments } from 'expo-router';
import { useAuth } from '../../providers/auth-provider';
import { useLaunchReady } from '../../providers/launch-ready-context';
import { useConsentSettled } from '../../lib/consent-hooks';
import { accountAgeHours } from '../../lib/account-age';
import { noteLaunchPrompt, wasLaunchPromptShown } from '../../lib/launch-prompts';
import { useProfile } from '../../lib/graphql/hooks';
import { useClaim, useEligibility, useInvitation } from '../../lib/referrals/hooks';
import { ModalSheet } from '../ModalSheet';
import { SheetTopBar } from '../SheetTopBar';
import { MEDIUM_LARGE_SNAP_POINTS } from '../sheet-snap-points';
import { spacing } from '../../theme/tokens';
import { ReferralClaim } from './ReferralClaim';

/** Never put an invitation above a sign-in, consent, onboarding or a deep
 * link destination. Older accounts don't make a referral request at launch. */
export function ReferralPromptGate() {
  const ready = useLaunchReady();
  const consentSettled = useConsentSettled();
  const { isAuthenticated } = useAuth();
  const { data: profile } = useProfile({ enabled: isAuthenticated });
  const segments: readonly string[] = useSegments();
  const age = accountAgeHours(profile?.createdAt, Date.now());
  if (!profile || !isAuthenticated || !ready || !consentSettled || age === null || age >= 24) {
    return null;
  }
  return <Prompt key={profile.id} userId={profile.id} onTabs={segments[0] === '(tabs)' && segments.length <= 2} />;
}

function Prompt({ userId, onTabs }: { userId: string; onTabs: boolean }) {
  const { t } = useTranslation('referralMobile');
  const { eligible, data } = useEligibility(userId);
  const suggestion = useInvitation(userId, eligible, !!data?.dismissed);
  const dismiss = useClaim(userId);
  const [visible, setVisible] = useState(false);
  const [finished, setFinished] = useState(false);
  const show = onTabs && eligible && (!data?.dismissed || !!suggestion) && !finished;
  useEffect(() => {
    if (!show) {
      setVisible(false);
      return;
    }
    // Let the first-board and import routes settle before presenting a sheet.
    const timer = setTimeout(() => {
      // Not on top of the Climb later introduction: the next launch asks.
      if (!wasLaunchPromptShown('climbLaterIntro')) {
        noteLaunchPrompt('referral');
        setVisible(true);
      }
    }, 1500);
    return () => clearTimeout(timer);
  }, [show]);

  function close() {
    setFinished(true);
    dismiss.mutate(null);
  }

  if (!visible || !show) {
    return null;
  }
  return (
    <ModalSheet
      visible
      scrollable
      snapPoints={MEDIUM_LARGE_SNAP_POINTS}
      onClose={close}
      onDisplaced={() => setFinished(true)}
      header={<SheetTopBar title={t('who')} leading={{ kind: 'close', onPress: close }} />}
      contentContainerStyle={{ padding: spacing[4] }}
    >
      <ReferralClaim userId={userId} suggestion={suggestion} onDone={() => setFinished(true)} />
    </ModalSheet>
  );
}
