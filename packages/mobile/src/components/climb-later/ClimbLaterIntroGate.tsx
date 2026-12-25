import { useCallback, useEffect, useState } from 'react';
import { Platform } from 'react-native';
import * as Linking from 'expo-linking';
import { useSegments } from 'expo-router';
import { useClimbLaterIntroOwed } from '../../hooks/use-climb-later-intro-owed';
import { useClimbLaterIntroTurn } from '../../hooks/use-climb-later-intro-turn';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import type { ClimbLaterIntroContent } from '../../lib/climb-later/climb-later-intro-rule';
import { useClimbLaterIntroSettled } from '../../lib/climb-later/climb-later-intro-state';
import { LAUNCH_PROMPT_ROUTES, noteLaunchPrompt } from '../../lib/launch-prompts';
import { useAuth } from '../../providers/auth-provider';
import { ClimbLaterIntroPrompt } from './ClimbLaterIntroPrompt';

/**
 * Tells a climber once that their favorites are now Climb later (#6002). Renders
 * nothing for anybody else, and nothing in the browser app.
 * `climb-later-intro-rule.ts` holds who and when.
 */
export function ClimbLaterIntroGate() {
  return Platform.OS === 'web' ? null : <PhoneGate />;
}

function PhoneGate() {
  const { isAuthenticated } = useAuth();
  const { userId } = useStoredUserId(isAuthenticated);
  // Signed out, only the prompts this launch brings are kept: a climber can sign in before it is over.
  return isAuthenticated && userId ? <AccountGate key={userId} userId={userId} /> : <PromptRoutes />;
}

/** An account that is settled pays for one read of the phone's storage and nothing else. */
function AccountGate({ userId }: { userId: string }) {
  const [content, setContent] = useState<ClimbLaterIntroContent | null>(null);
  const handleGone = useCallback(() => setContent(null), []);
  const isSettled = useClimbLaterIntroSettled(userId);
  // Before the settled check: the account is settled while the sheet is still up.
  if (content) {
    return <ClimbLaterIntroPrompt userId={userId} content={content} onGone={handleGone} />;
  }
  return isSettled ? null : <Unsettled userId={userId} onTurn={setContent} />;
}

type TurnProps = { userId: string; onTurn: (content: ClimbLaterIntroContent) => void };

function Unsettled({ userId, onTurn }: TurnProps) {
  const isOwed = useClimbLaterIntroOwed(userId);
  // From here on, also while the account's date is loading: a link that arrives has somewhere to
  // take the climber. Not while signed out, when it can be a browser sign-in coming back.
  useEffect(() => {
    const subscription = Linking.addEventListener('url', () => noteLaunchPrompt('link'));
    return () => subscription.remove();
  }, []);
  return (
    <>
      <PromptRoutes />
      {isOwed ? <TurnWatcher userId={userId} onTurn={onTurn} /> : null}
    </>
  );
}

function PromptRoutes() {
  const [topSegment] = useSegments();
  useEffect(() => {
    if (LAUNCH_PROMPT_ROUTES.has(topSegment)) {
      noteLaunchPrompt('route');
    }
  }, [topSegment]);
  return null;
}

/** Its own component, so nobody but a climber who is owed the sheet pays for what it watches. */
function TurnWatcher({ userId, onTurn }: TurnProps) {
  useClimbLaterIntroTurn(userId, onTurn);
  return null;
}
