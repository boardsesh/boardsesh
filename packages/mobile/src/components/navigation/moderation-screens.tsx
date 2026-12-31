import { Stack } from 'expo-router';

/**
 * The moderation feed and its queues, as ONE root modal each and not a copy in every tab stack. The play
 * drawer's Community section links into the feed, and /play is itself a root transparentModal, so a push
 * aimed at a tab stack lands BENEATH the player (dead tap, stranded screen). A root modal card presents
 * above whatever is open, so Settings, both tabs' proposal notifications and the drawer all push the same
 * route. Each one titles itself on its own Stack.Screen, the way about/changelog/scout do.
 *
 * Elements, not a component, and the options written out each time, for the reasons `full-screen-covers.tsx`
 * has.
 */
export const moderationScreens = [
  <Stack.Screen key="moderation" name="moderation" options={{ presentation: 'modal', headerShown: true }} />,
  <Stack.Screen
    key="moderation/spray-walls"
    name="moderation/spray-walls"
    options={{ presentation: 'modal', headerShown: true }}
  />,
  <Stack.Screen
    key="moderation/videos"
    name="moderation/videos"
    options={{ presentation: 'modal', headerShown: true }}
  />,
  <Stack.Screen
    key="moderation/links"
    name="moderation/links"
    options={{ presentation: 'modal', headerShown: true }}
  />,
  <Stack.Screen
    key="moderation/climbers"
    name="moderation/climbers"
    options={{ presentation: 'modal', headerShown: true }}
  />,
  <Stack.Screen
    key="moderation/climber/[userId]"
    name="moderation/climber/[userId]"
    options={{ presentation: 'modal', headerShown: true }}
  />,
  <Stack.Screen
    key="moderation/comments"
    name="moderation/comments"
    options={{ presentation: 'modal', headerShown: true }}
  />,
  <Stack.Screen
    key="moderation/gym-notices"
    name="moderation/gym-notices"
    options={{ presentation: 'modal', headerShown: true }}
  />,
  <Stack.Screen
    key="moderation/session/[sessionId]"
    name="moderation/session/[sessionId]"
    options={{ presentation: 'modal', headerShown: true }}
  />,
  <Stack.Screen
    key="moderation/gym/[gym]"
    name="moderation/gym/[gym]"
    options={{ presentation: 'modal', headerShown: true }}
  />,
];
