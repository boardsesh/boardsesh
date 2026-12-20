'use client';

import React, { useEffect, useState } from 'react';
import Button from '@mui/material/Button';
import { useTranslation } from 'react-i18next';
import { useMarketingSession } from '@/app/components/marketing/marketing-session-store';
import { useGymExpectedViewer } from './gym-viewer-context';

type Props = React.ComponentProps<typeof import('./gym-page-manage-button-runtime').default>;
export default function GymPageManageButton(props: Props) {
  const { t } = useTranslation('common');
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const { session } = useMarketingSession();
  const expectedViewerKey = useGymExpectedViewer();
  const [Runtime, setRuntime] = useState<React.ComponentType<Props> | null>(null);
  useEffect(() => {
    // Keep the gym viewer checks while the staff interaction providers load.
    let mounted = true;
    setFailed(false);
    if (expectedViewerKey !== undefined && session.status !== 'authenticated') {
      return;
    }
    void import('./gym-page-manage-button-runtime')
      .then(async ({ default: Component }) => {
        const { default: StaffProviders } = await import('./gym-staff-providers');
        if (mounted) {
          setRuntime(
            () =>
              function StaffRuntime(runtimeProps: Props) {
                return (
                  <StaffProviders>
                    <Component {...runtimeProps} />
                  </StaffProviders>
                );
              },
          );
        }
      })
      .catch(() => {
        if (mounted) {
          setFailed(true);
        }
      });
    return () => {
      mounted = false;
    };
  }, [expectedViewerKey, session.status, attempt]);
  if (Runtime) {
    return <Runtime {...props} />;
  } else {
    if (failed) {
      return <Button onClick={() => setAttempt((previous) => previous + 1)}>{t('actions.retry')}</Button>;
    } else {
      return null;
    }
  }
}
