import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { reportHandledError } from '../../lib/error-reporting';
import { gymNoticeBody, GYM_NOTICE_MAX_LENGTH } from '../../lib/gym-notices/gym-notice-body';
import { postGymNotice } from '../../lib/gym-notices/gym-notice-requests';
import { gymNoticeTrouble, type GymNoticeTrouble } from '../../lib/gym-notices/gym-notice-trouble';
import { refreshGymNotices } from '../../lib/gym-notices/use-gym-notice';

/** What they write for the gym's climbers, and putting it up. `onPosted` runs once it is. */
export function usePostGymNotice(gymUuid: string, onPosted: () => void) {
  const client = useQueryClient();
  const [written, setWritten] = useState('');
  const [trouble, setTrouble] = useState<GymNoticeTrouble | null>(null);
  const [isPosting, setIsPosting] = useState(false);
  // A second tap comes before the page is drawn again.
  const isBusy = useRef(false);

  const body = gymNoticeBody(written);
  const post = async () => {
    if (isBusy.current || body.length === 0 || body.length > GYM_NOTICE_MAX_LENGTH) {
      return;
    }
    isBusy.current = true;
    setIsPosting(true);
    setTrouble(null);
    const account = captureAuthCredentialGeneration();
    let refused: GymNoticeTrouble | null = null;
    try {
      await postGymNotice(gymUuid, body);
    } catch (error) {
      refused = gymNoticeTrouble(error);
      if (refused === 'failed' || refused === 'refused') {
        reportHandledError(error, { tags: { source: 'gym-notice', op: 'post' } });
      }
    }
    // Home and the gym page. Also after a failure: it may be up, with only the answer lost.
    void refreshGymNotices(client);
    isBusy.current = false;
    setIsPosting(false);
    if (refused) {
      setTrouble(refused);
    } else if (isAuthCredentialGenerationCurrent(account)) {
      onPosted();
    }
  };

  return {
    written,
    write: useCallback((text: string) => {
      setWritten(text);
      setTrouble(null);
    }, []),
    length: body.length,
    trouble,
    isPosting,
    canPost: body.length > 0 && body.length <= GYM_NOTICE_MAX_LENGTH && !isPosting,
    post,
  };
}
