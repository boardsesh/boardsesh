'use client';

import React, { useEffect, useRef, useState } from 'react';
import Button from '@mui/material/Button';
import { useTranslation } from 'react-i18next';
import { useMarketingSession } from '@/app/components/marketing/marketing-session-store';
import type { GymFollowButtonProps } from './gym-follow-runtime';

export default function GymFollowButton(props: GymFollowButtonProps) {
  const { t } = useTranslation('common');
  const { session } = useMarketingSession();
  const [Runtime, setRuntime] = useState<React.ComponentType<GymFollowButtonProps> | null>(null);
  const [failed, setFailed] = useState(false);
  const importing = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const activate = () => {
    if (importing.current) {
      return;
    }
    importing.current = true;
    setFailed(false);
    void import('./gym-follow-runtime')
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
  };
  if (session.status !== 'authenticated' || session.data.user.id === props.ownerId) {
    return null;
  }
  if (Runtime) {
    return <Runtime {...props} initialToggle />;
  }
  const resolveFollowLabel = () => {
    if (failed) {
      return t('actions.retry');
    }
    if (props.isFollowedByMe) {
      return t('follow.following');
    }
    return t('follow.follow');
  };
  return (
    <Button
      variant={props.isFollowedByMe ? 'outlined' : 'contained'}
      size="small"
      onClick={activate}
      sx={{ minWidth: 90, textTransform: 'none' }}
    >
      {resolveFollowLabel()}
    </Button>
  );
}
