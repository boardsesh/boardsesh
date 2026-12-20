'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import { useTranslation } from 'react-i18next';

type Props = { gymUuid: string; title: string; summary: string; hasComments: boolean };
export default function GymDiscussion({ gymUuid, title, summary, hasComments }: Props) {
  const { t } = useTranslation('common');
  const container = useRef<HTMLDivElement>(null);
  const [Runtime, setRuntime] = useState<React.ComponentType<{ gymUuid: string; title: string }> | null>(null);
  const [failed, setFailed] = useState(false);
  const importing = useRef(false);
  const mounted = useRef(true);
  const activate = useCallback(() => {
    if (importing.current) {
      return;
    }
    importing.current = true;
    setFailed(false);
    void import('./gym-discussion-runtime')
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
  useEffect(() => {
    mounted.current = true;
    if (!hasComments) {
      return () => {
        mounted.current = false;
      };
    }
    const element = container.current;
    if (!element) {
      return;
    }
    if (typeof IntersectionObserver === 'undefined') {
      activate();
      return () => {
        mounted.current = false;
      };
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          activate();
        }
      },
      { rootMargin: '300px' },
    );
    observer.observe(element);
    return () => {
      mounted.current = false;
      observer.disconnect();
    };
  }, [activate, hasComments]);
  const renderDiscussion = () => {
    if (Runtime) {
      return <Runtime gymUuid={gymUuid} title={title} />;
    }
    if (hasComments) {
      return (
        <Typography component="h2" variant="h6">
          {title}
        </Typography>
      );
    }
    return null;
  };
  const content = (
    <>
      {renderDiscussion()}
      {failed && <Button onClick={activate}>{t('actions.retry')}</Button>}
    </>
  );
  return (
    <Box ref={container}>
      {hasComments ? (
        content
      ) : (
        <Box
          component="details"
          onToggle={(event) => {
            if ((event.currentTarget as HTMLDetailsElement).open && !Runtime) {
              activate();
            }
          }}
        >
          <Box component="summary" sx={{ minHeight: 44, cursor: 'pointer' }}>
            {summary}
          </Box>
          {content}
        </Box>
      )}
    </Box>
  );
}
