import { useState, useSyncExternalStore } from 'react';
import { Linking, Platform } from 'react-native';
import { useRouter, usePreventRemove } from 'expo-router';
import { CONSENT_COPY_VERSION } from '@boardsesh/consent';
import { decideAnalyticsConsent } from '../src/providers/consent-provider';
import { PrivacyConsentView } from '../src/components/privacy/PrivacyConsentView';
import { useBlockBack } from '../src/components/onboarding/use-block-back';
import { PRIVACY_POLICY_URL } from '../src/components/privacy/privacy-policy-url';
import { track } from '../src/lib/analytics';
import { reportHandledError } from '../src/lib/error-reporting';
import { applyPosthogConsent } from '../src/lib/posthog-client';
import { getConsentSnapshot, subscribeConsent } from '../src/lib/consent-state';
import { holdUntilLaunchReady } from '../src/components/launch-update/hold-until-launch-ready';

function PrivacyConsentScreen() {
  const router = useRouter();
  const consent = useSyncExternalStore(subscribeConsent, getConsentSnapshot, getConsentSnapshot);
  const [busy, setBusy] = useState(false);
  useBlockBack();
  // This also covers browser history and programmatic navigation. A decision
  // releases the guard synchronously before React has rendered the new choice.
  usePreventRemove(!consent.settled, ({ repeat }) => {
    if (getConsentSnapshot().settled) {
      repeat();
    }
  });
  const choose = (analytics: 'granted' | 'denied') => {
    if (busy || !getConsentSnapshot().loaded) {
      return;
    }
    setBusy(true);
    // Choice is synchronous; network synchronization never holds the route open.
    const resolveChoose = () => {
      if (Platform.OS === 'ios') {
        return 'ios' as const;
      }
      if (Platform.OS === 'android') {
        return 'android' as const;
      }
      return 'web' as const;
    };
    void decideAnalyticsConsent(analytics, resolveChoose(), CONSENT_COPY_VERSION)
      .then(async () => {
        await applyPosthogConsent();
        if (analytics === 'granted') {
          track('Consent Decided', { analytics: 'granted' });
        }
      })
      .catch(reportHandledError);
    if (!router.canDismiss()) {
      router.replace('/');
    }
  };
  return (
    <PrivacyConsentView
      choicesDisabled={busy || !consent.loaded}
      onAllow={() => choose('granted')}
      onDeny={() => choose('denied')}
      onOpenPrivacyPolicy={() => {
        void Linking.openURL(PRIVACY_POLICY_URL).catch(reportHandledError);
      }}
    />
  );
}

export default holdUntilLaunchReady(PrivacyConsentScreen);
