'use client';

import React, { useState, useCallback, useEffect, useRef } from 'react';
import Box from '@mui/material/Box';
import TextField from '@mui/material/TextField';
import MuiButton from '@mui/material/Button';
import MuiTypography from '@mui/material/Typography';
import { useTranslation } from 'react-i18next';

const MAX_BODY_LENGTH = 2000;
const COUNTER_THRESHOLD = 1800;

type CommentFormProps = {
  /** Resolves whether it is up. What they wrote stays in the field when it is not. */
  onSubmit: (body: string) => Promise<boolean>;
  onCancel?: () => void;
  initialBody?: string;
  placeholder?: string;
  autoFocus?: boolean;
  submitLabel?: string;
};

export default function CommentForm({
  onSubmit,
  onCancel,
  initialBody = '',
  placeholder,
  autoFocus = false,
  submitLabel,
}: CommentFormProps) {
  const { t } = useTranslation('common');
  const [body, setBody] = useState(initialBody);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const wasRefusedRef = useRef(false);
  const isOverLimit = body.length > MAX_BODY_LENGTH;

  // The field is disabled while a comment is sent, which takes the cursor out of
  // it. A refused one is there to be changed, so the cursor goes back, unless the
  // climber has moved on to something else by then.
  useEffect(() => {
    if (isSubmitting || !wasRefusedRef.current) {
      return;
    }
    const focused = document.activeElement;
    if (!focused || focused === document.body || formRef.current?.contains(focused)) {
      fieldRef.current?.focus();
    }
  }, [isSubmitting]);

  const handleSubmit = useCallback(async () => {
    const trimmed = body.trim();
    // The keyboard shortcut gets here without the button, so the limit counts here too.
    if (!trimmed || isOverLimit || isSubmitting) {
      return;
    }

    setIsSubmitting(true);
    try {
      const isUp = await onSubmit(trimmed);
      wasRefusedRef.current = !isUp;
      if (isUp && !initialBody) {
        setBody('');
      }
    } finally {
      setIsSubmitting(false);
    }
  }, [body, isOverLimit, isSubmitting, onSubmit, initialBody]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        void handleSubmit();
      }
    },
    [handleSubmit],
  );

  const showCounter = body.length > COUNTER_THRESHOLD;
  const resolvedPlaceholder = placeholder ?? t('comment.placeholder');
  const resolvedSubmitLabel = submitLabel ?? t('comment.submit');

  return (
    <Box ref={formRef} sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      <TextField
        inputRef={fieldRef}
        multiline
        minRows={2}
        maxRows={6}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={resolvedPlaceholder}
        autoFocus={autoFocus}
        disabled={isSubmitting}
        size="small"
        fullWidth
      />
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Box>
          {showCounter && (
            <MuiTypography variant="caption" sx={{ color: isOverLimit ? 'var(--color-error)' : 'var(--neutral-500)' }}>
              {body.length}/{MAX_BODY_LENGTH}
            </MuiTypography>
          )}
        </Box>
        <Box sx={{ display: 'flex', gap: 1 }}>
          {onCancel && (
            <MuiButton size="small" onClick={onCancel} disabled={isSubmitting}>
              {t('comment.cancel')}
            </MuiButton>
          )}
          <MuiButton
            size="small"
            variant="contained"
            onClick={handleSubmit}
            disabled={!body.trim() || isOverLimit || isSubmitting}
          >
            {resolvedSubmitLabel}
          </MuiButton>
        </Box>
      </Box>
    </Box>
  );
}
