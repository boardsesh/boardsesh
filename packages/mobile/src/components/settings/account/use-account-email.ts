import { useEffect } from 'react';
import { useIsFocused } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  requestAccountEmail,
  type AccountEmailRequest,
  type AccountEmailReply,
} from '@boardsesh/auth-protocol/account-email-client';
import { useIsAppBackgrounded } from '../../../lib/app-visibility';
import {
  captureAuthCredentialGeneration,
  getAuthToken,
  isAuthCredentialGenerationCurrent,
} from '../../../lib/auth-store';
import { authenticatedFetch } from '../../../lib/auth-interceptor';
import { BACKEND_URL } from '../../../lib/env';
import { readLocalUserId } from '../../../lib/local-user-id';

type Profile = { id: string; email?: string | null };

/** Only the signed-in account's address status is cached. A password never enters React Query. */
export function useAccountEmail(profile: Profile | undefined) {
  const userId = profile?.id;
  const generation = captureAuthCredentialGeneration();
  const queryKey = ['accountEmail', userId, generation] as const;
  const client = useQueryClient();
  const focused = useIsFocused();
  const backgrounded = useIsAppBackgrounded();

  async function request(body: AccountEmailRequest): Promise<AccountEmailReply> {
    const unavailable = { status: 'unavailable' } as const;
    try {
      // A remembered browser identity can outlive its token. Never allow a
      // Settings request to fall back to the password-only correction flow.
      const token = await getAuthToken();
      if (
        !userId ||
        !token ||
        (await readLocalUserId(token)) !== userId ||
        !isAuthCredentialGenerationCurrent(generation)
      ) {
        return unavailable;
      }
      const reply = await requestAccountEmail(BACKEND_URL, body, undefined, authenticatedFetch);
      return isAuthCredentialGenerationCurrent(generation) ? reply : unavailable;
    } catch {
      return unavailable;
    }
  }

  const status = useQuery({
    queryKey,
    queryFn: () => request({ action: 'status' }),
    enabled: !!userId && focused && !backgrounded,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const currentEmail = status.data?.email;
  useEffect(() => {
    // Returning to the app after confirming in a browser updates the shared profile too.
    if (currentEmail && currentEmail !== profile?.email && isAuthCredentialGenerationCurrent(generation)) {
      void client.invalidateQueries({ queryKey: ['profile'] });
    }
  }, [client, currentEmail, profile?.email, generation]);

  async function update(body: Extract<AccountEmailRequest, { action: 'change' }> | { action: 'cancel' }) {
    const reply = await request(body);
    // Rollback can start while the screen is open. A refused resend can still
    // be cancelled, and a successful cancellation needn't allow a new change.
    if (reply.status === 'unavailable' && isAuthCredentialGenerationCurrent(generation)) {
      // A timeout or SMTP error may follow a committed mutation. Keep the
      // form's error if we also cannot read status, never claim delivery.
      const latest = await request({ action: 'status' });
      if (latest.email || latest.status === 'disabled') {
        await client.cancelQueries({ queryKey });
        if (isAuthCredentialGenerationCurrent(generation)) {
          client.setQueryData(queryKey, latest);
          return { ...reply, pendingEmail: latest.pendingEmail };
        }
      }
    }
    if (reply.status === 'disabled' || reply.status === 'cancelled') {
      if (isAuthCredentialGenerationCurrent(generation)) {
        await status.refetch();
      }
      return reply;
    }
    if (body.action === 'change' && (reply.status === 'sent' || reply.status === 'pending')) {
      await client.cancelQueries({ queryKey });
      if (isAuthCredentialGenerationCurrent(generation)) {
        client.setQueryData<AccountEmailReply>(queryKey, {
          ...status.data,
          status: 'pending',
          pendingEmail: reply.pendingEmail ?? body.newEmail,
        });
      }
    }
    return reply;
  }
  return { status, update, generation };
}
