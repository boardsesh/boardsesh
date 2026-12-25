import { useCallback, useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { useSegments } from 'expo-router';
import { useClimbLaterIntroTurn } from '../../hooks/use-climb-later-intro-turn';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import {
  loadClimbLaterIntroInstall,
  readClimbLaterIntroInstall,
  type ClimbLaterIntroInstall,
} from '../../lib/climb-later/climb-later-intro-install';
import { isClimbLaterIntroOwed, type ClimbLaterIntroContent } from '../../lib/climb-later/climb-later-intro-rule';
import { useProfile } from '../../lib/graphql/hooks';
import { LAUNCH_PROMPT_ROUTES, noteLaunchPrompt } from '../../lib/launch-prompts';
import { useAuth } from '../../providers/auth-provider';
import { ClimbLaterIntroPrompt } from './ClimbLaterIntroPrompt';

/**
 * Tells a climber once that their favorites are now Climb later (#6002). Renders
 * nothing for anybody else, and nothing in the browser app, which has no install
 * to tell an old climber by.
 *
 * Mounted from the first frame, signed in or not: the record it loads says
 * whether the app was here before, and has to be written before the climber can
 * sign in or pick a board. `climb-later-intro-rule.ts` holds who and when.
 */
export function ClimbLaterIntroGate() {
  return Platform.OS === 'web' ? null : <PhoneGate />;
}

function PhoneGate() {
  const [install, setInstall] = useState<ClimbLaterIntroInstall | null>(readClimbLaterIntroInstall);
  useEffect(() => {
    let isCurrent = true;
    void loadClimbLaterIntroInstall().then((loaded) => {
      if (isCurrent) {
        setInstall(loaded);
      }
    });
    return () => {
      isCurrent = false;
    };
  }, []);

  const [topSegment] = useSegments();
  useEffect(() => {
    if (LAUNCH_PROMPT_ROUTES.has(topSegment)) {
      noteLaunchPrompt('route');
    }
  }, [topSegment]);

  const { isAuthenticated } = useAuth();
  const { userId } = useStoredUserId(isAuthenticated);
  if (!install?.hadApp || !isAuthenticated || !userId) {
    return null;
  }
  return <AccountGate key={userId} userId={userId} />;
}

function AccountGate({ userId }: { userId: string }) {
  const [content, setContent] = useState<ClimbLaterIntroContent | null>(null);
  const handleGone = useCallback(() => setContent(null), []);
  // Read again on every render: `handleGone` follows `markClimbLaterIntroSeen`.
  const install = readClimbLaterIntroInstall();
  const needsAge = install !== null && isClimbLaterIntroOwed(install, userId, undefined) === undefined;
  const { data: profile } = useProfile({ enabled: needsAge });
  if (content) {
    return <ClimbLaterIntroPrompt userId={userId} content={content} onGone={handleGone} />;
  }
  // The profile of the account before can still be in the cache for a moment.
  const accountCreatedAt = profile?.id === userId ? profile.createdAt : undefined;
  if (!install || isClimbLaterIntroOwed(install, userId, accountCreatedAt) !== true) {
    return null;
  }
  return <TurnWatcher userId={userId} onTurn={setContent} />;
}

/** Its own component, so nobody but a climber who is owed the sheet pays for what it watches. */
function TurnWatcher({ userId, onTurn }: { userId: string; onTurn: (content: ClimbLaterIntroContent) => void }) {
  useClimbLaterIntroTurn(userId, onTurn);
  return null;
}
