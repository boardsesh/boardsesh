'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Button from '@mui/material/Button';
import { useTranslation } from 'react-i18next';
import type { GymClaimPlacement } from '@boardsesh/analytics';
import type { GymClaimCtaProps } from './gym-claim-runtime';
import { GymClaimCalloutBox } from './gym-claim-callout';
import { useGymClaimRequests } from './gym-claim-request';
import { shouldAutoOpenClaimDialog } from './gym-claim-cta-logic';
import { loadGymClaimRuntime } from './gym-claim-loader';

export default function GymClaimCta(props: GymClaimCtaProps) {
  const { t } = useTranslation('common');
  const [Runtime, setRuntime] = useState<React.ComponentType<GymClaimCtaProps> | null>(null);
  const [failed, setFailed] = useState(false);
  const pending = useRef<GymClaimPlacement | undefined>(undefined);
  const importing = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const activate = useCallback((placement?: GymClaimPlacement) => {
    if (placement && pending.current === undefined) {
      pending.current = placement;
    }
    if (importing.current) {
      return;
    }
    importing.current = true;
    setFailed(false);
    void loadGymClaimRuntime()
      .then(({ default: Component }) => {
        if (mounted.current) {
          setRuntime(() => Component);
        }
      })
      .catch(() => {
        if (mounted.current) {
          setFailed(true);
        }
      })
      .finally(() => {
        importing.current = false;
      });
  }, []);
  useGymClaimRequests(
    props.gymUuid,
    (placement) => {
      activate(placement);
    },
    !Runtime,
  );
  useEffect(() => {
    if (shouldAutoOpenClaimDialog(props.claimParam)) {
      activate();
    }
  }, [props.claimParam, activate]);
  if (Runtime) {
    return <Runtime {...props} initialPlacement={pending.current} />;
  }
  return (
    <>
      <GymClaimCalloutBox
        viewerState={props.viewerState}
        className={props.className}
        onClaim={() => activate('gym-page')}
      />
      {failed && <Button onClick={() => activate()}>{t('actions.retry')}</Button>}
    </>
  );
}
