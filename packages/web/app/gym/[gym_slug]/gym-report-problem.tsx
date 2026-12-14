'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import Tooltip from '@mui/material/Tooltip';
import FlagOutlined from '@mui/icons-material/FlagOutlined';
import { GYM_REPORT_KEY, readReportReturnKey } from '@/app/components/directory-reports/report-return-param';
import { loadGymReportRuntime } from './gym-report-loader';
import type GymReportProblemRuntime from './gym-report-problem-runtime';
export type { GymReportBoard } from './gym-report-problem-runtime';

type ReportProps = React.ComponentProps<typeof GymReportProblemRuntime>;
type Listener = (gymUuid: string, key: string, trigger?: HTMLElement) => void;
const listeners = new Set<Listener>();
const pending = new Map<string, string>();
const pendingFocus = new Map<string, HTMLElement>();
function requestGymReport(gymUuid: string, key: string, trigger?: HTMLElement) {
  if (trigger) {
    pendingFocus.set(gymUuid, trigger);
  }
  pending.set(gymUuid, key);
  listeners.forEach((listener) => listener(gymUuid, key, trigger));
}

export function GymReportProblemHost(props: ReportProps) {
  const { t } = useTranslation('common');
  const [Runtime, setRuntime] = useState<React.ComponentType<ReportProps> | null>(null);
  const [failed, setFailed] = useState(false);
  const [activeKey, setActiveKey] = useState<string | undefined>(undefined);
  const [sequence, setSequence] = useState(0);
  const triggerRef = useRef<HTMLElement | undefined>(undefined);
  const importing = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    const activate = (gymUuid: string, key: string, trigger?: HTMLElement) => {
      if (gymUuid !== props.gym.uuid || importing.current) {
        return;
      }
      if (trigger) {
        triggerRef.current = trigger;
      }
      setActiveKey(key);
      setSequence((previous) => previous + 1);
      pending.delete(gymUuid);
      if (importing.current) {
        return;
      }
      importing.current = true;
      setFailed(false);
      void loadGymReportRuntime()
        .then(({ default: Component }) => {
          if (mounted.current) {
            if (triggerRef.current?.isConnected) {
              triggerRef.current.focus();
            }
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
    listeners.add(activate);
    const intent = pending.get(props.gym.uuid) ?? readReportReturnKey(window.location.search);
    if (intent) {
      activate(props.gym.uuid, intent, pendingFocus.get(props.gym.uuid));
    }
    return () => {
      mounted.current = false;
      listeners.delete(activate);
      pending.delete(props.gym.uuid);
      pendingFocus.delete(props.gym.uuid);
    };
  }, [props.gym.uuid]);
  return (
    <>
      {Runtime && (
        <Runtime
          key={sequence}
          {...props}
          initialKey={activeKey}
          restoreTrigger={() => {
            if (triggerRef.current?.isConnected) {
              triggerRef.current.focus();
            }
          }}
        />
      )}
      {failed && (
        <Button onClick={() => requestGymReport(props.gym.uuid, activeKey ?? GYM_REPORT_KEY, triggerRef.current)}>
          {t('actions.retry')}
        </Button>
      )}
    </>
  );
}

/** The 44px flag at the end of a board row. */
export function ReportBoardButton({
  gymUuid,
  boardUuid,
  boardName,
}: {
  gymUuid: string;
  boardUuid: string;
  boardName: string;
}) {
  const { t } = useTranslation('boards');
  return (
    <Tooltip title={t('report.action')}>
      <IconButton
        aria-label={t('report.actionAria', { name: boardName })}
        onClick={(event) => requestGymReport(gymUuid, boardUuid, event.currentTarget)}
        sx={{ width: 44, height: 44, color: 'var(--neutral-500)' }}
      >
        <FlagOutlined fontSize="small" />
      </IconButton>
    </Tooltip>
  );
}

/**
 * "Report a problem" for the gym listing itself: a quiet text button in the gym
 * page's details column (shown signed out too), an outlined one beside Claim
 * on the manage lock state.
 */
export function ReportGymButton({
  gymUuid,
  variant = 'text',
  label,
}: {
  gymUuid: string;
  variant?: 'text' | 'outlined';
  /** Defaults to "Report a problem". The owner's delete section says "Ask us to remove it". */
  label?: string;
}) {
  const { t } = useTranslation('boards');
  const button = (
    <Button
      variant={variant}
      size={variant === 'text' ? 'small' : 'medium'}
      startIcon={<FlagOutlined sx={{ fontSize: variant === 'text' ? 16 : undefined }} />}
      onClick={(event) => requestGymReport(gymUuid, GYM_REPORT_KEY, event.currentTarget)}
      sx={{ textTransform: 'none', minHeight: 44, ...(variant === 'text' ? { color: 'text.secondary' } : {}) }}
    >
      {label ?? t('report.action')}
    </Button>
  );
  return variant === 'text' ? <Box sx={{ mb: 3 }}>{button}</Box> : button;
}
