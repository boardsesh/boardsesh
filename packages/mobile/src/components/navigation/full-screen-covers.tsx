import { Stack } from 'expo-router';
import {
  createClimbRouteAnimation,
  createClimbUsesModalCard,
  currentCreateClimbPresentation,
} from '../create-climb/create-climb-presentation';

/**
 * Root routes that cover the live tabs, each over an opaque backing it paints
 * itself. They use `transparentModal` and NOT `fullScreenModal`, which snapshots
 * the iOS 26 tab bar (hard rule 2, docs/mobile/mobile-sheets-vs-routes.md). The
 * swipe to dismiss is off, because every one of them has drags of its own.
 *
 * Elements, not a component: a navigator only reads `Stack.Screen` children. The
 * options are written out each time because root-modal-launch-hold-guard.test.ts
 * reads this file as text.
 */
export const fullScreenCovers = [
  // The monthly recap story (#8682): taps, a hold and its own pull-down.
  <Stack.Screen
    key="profile-recap"
    name="profile-recap"
    options={{ presentation: 'transparentModal', headerShown: false, gestureEnabled: false, animation: 'fade' }}
  />,
  // The kiosk for an iPad mounted at the board. It covers the sidebar, the tab bar
  // and the bottom accessory while they stay live behind it. Exit is the way out: a
  // stray swipe at the wall must not close it. Its Settings and profile pages push
  // inside its own Stack.
  <Stack.Screen
    key="wall-display"
    name="wall-display"
    options={{ presentation: 'transparentModal', headerShown: false, gestureEnabled: false, animation: 'fade' }}
  />,
  <Stack.Screen
    key="my-attempts"
    name="my-attempts"
    options={{ presentation: 'transparentModal', headerShown: false, gestureEnabled: false, animation: 'fade' }}
  />,
  <Stack.Screen
    key="review-videos"
    name="review-videos"
    options={{ presentation: 'transparentModal', headerShown: false, gestureEnabled: false, animation: 'fade' }}
  />,
  // Two videos of one climb. The stage and the scrubber are drags.
  <Stack.Screen
    key="compare"
    name="compare"
    options={{ presentation: 'transparentModal', headerShown: false, gestureEnabled: false, animation: 'fade' }}
  />,
  // One video posted here, with Compare's scrubber.
  <Stack.Screen
    key="video"
    name="video"
    options={{ presentation: 'transparentModal', headerShown: false, gestureEnabled: false, animation: 'fade' }}
  />,
  // Posting a video to a climb: a trim strip is a drag, and leaving can ask first. Presented like New climb,
  // so a card on an iPad, decided when the route is pushed. With `picks` it opens the phone's picker itself, and
  // what is under it stays in sight until then (app/post-video.tsx). Android's `modal` would take that away.
  <Stack.Screen
    key="post-video"
    name="post-video"
    options={({ route }) => {
      const picks = route.params !== undefined && 'picks' in route.params;
      const isCard = picks ? currentCreateClimbPresentation() === 'card' : createClimbUsesModalCard();
      return {
        presentation: isCard ? 'modal' : 'transparentModal',
        headerShown: false,
        gestureEnabled: false,
        ...createClimbRouteAnimation(),
        ...(picks ? { animation: 'none', contentStyle: { backgroundColor: 'transparent' } } : null),
      };
    }}
  />,
  // "Which climb?" for a video that another app shared. The Post screen opens over it, so the two are
  // presented the same way.
  <Stack.Screen
    key="share-video"
    name="share-video"
    options={() => ({
      presentation: createClimbUsesModalCard() ? 'modal' : 'transparentModal',
      headerShown: false,
      gestureEnabled: false,
      ...createClimbRouteAnimation(),
    })}
  />,
];
